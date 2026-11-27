import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { OAuth2Client } from 'google-auth-library';

// Each run uses its own local database. Email delivery is captured in-process.
const database = 'social_test_' + randomUUID().replaceAll('-', '');
process.env.NODE_ENV = 'test';
process.env.FIREBASE_PUSH_ENABLED = 'true';
process.env.WEB_CLIENT_IDS = 'integration-test';
process.env.REFRESH_TOKEN_EXPIRES_IN = '120';
process.env.DB_URI = `mongodb://127.0.0.1:${process.env.TEST_MONGO_PORT || 27017}/${database}`;
process.env.REDIS_URI = `redis://127.0.0.1:${process.env.TEST_REDIS_PORT || 6379}`;
process.env.ACCESS_USER_TOKEN_SIGNATURE = randomBytes(32).toString('hex');
process.env.REFRESH_USER_TOKEN_SIGNATURE = randomBytes(32).toString('hex');
const { default: app } = await import('../dist/app.js');
const { bootstrapDB } = await import('../dist/DB/connection.db.js');
const { cacheService } = await import('../dist/common/service/cache.service.js');
const { emailEvent } = await import('../dist/common/utils/email/email.event.js');
const { UserModel, PostModel, NotificationModel } = await import('../dist/DB/model/index.js');

test('authenticated social workflows and notifications persistence', async (t) => {
  await bootstrapDB();
  t.after(async () => {
    try { await mongoose.connection.dropDatabase(); }
    finally { await mongoose.disconnect(); }
  });
  await cacheService.connect();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await cacheService.quit();
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const codes = new Map();
  emailEvent.removeAllListeners('sendEmail');
  emailEvent.on('sendEmail', ({ recipients, data }) => codes.set(recipients.to, data.code));

  async function request(method, path, status, { token, body } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ': ' + (result.error_message || response.status));
    return result.data;
  }

  const credentials = new Map();
  async function account(firstName) {
    const email = firstName.toLowerCase() + '.' + randomUUID() + '@example.test';
    const password = randomUUID();
    credentials.set(email, { email, password });
    await request('POST', '/auth/signup', 201, {
      body: { firstName, lastName: 'Example', email, password, confirmPassword: password }
    });
    await request('PATCH', '/auth/confirm-email', 200, { body: { email, otp: codes.get(email) } });
    return request('POST', '/auth/login', 200, { body: { email, password } });
  }

  const viewer = await account('Viewer');
  const author = await account('Author');
  const outsider = await account('Other');
  const token = viewer.accessToken;
  let own, followed;

  await t.test('profile, ownership and post validation', async () => {
    const profile = await request('PATCH', '/users/me', 200, { token, body: { bio: 'Hello' } });
    assert.equal(profile.bio, 'Hello');
    assert.equal((await request('GET', '/users/me', 200, { token })).bio, 'Hello');
    await request('GET', '/posts/feed', 401);
    await request('POST', '/posts', 400, { token, body: { content: '  ' } });
    own = await request('POST', '/posts', 201, { token, body: { content: 'Mine' } });
    followed = await request('POST', '/posts', 201, { token: author.accessToken, body: { content: 'From a friend' } });
    await request('POST', '/posts', 201, { token: outsider.accessToken, body: { content: 'Unrelated' } });
    await request('PATCH', '/posts/' + followed.id, 403, { token, body: { content: 'Changed' } });
    const mine = await request('GET', '/posts', 200, { token });
    assert.deepEqual(mine.map(p => p.id), [own.id]);
  });

  await t.test('feed reflects follows, stable pagination and account availability', async () => {
    const follow = '/users/' + author.user.id + '/follow';
    const feed = async (query = '') => request('GET', '/posts/feed' + query, 200, { token });
    assert.deepEqual((await feed()).posts.map(p => p.id), [own.id]);
    await request('POST', '/users/' + viewer.user.id.toUpperCase() + '/follow', 409, { token });
    await request('POST', follow, 201, { token });
    assert.equal((await request('GET', '/users/' + author.user.id, 200, { token })).isFollowing, true);
    const date = new Date();
    await PostModel.collection.updateMany({}, { $set: { createdAt: date } });
    const page1 = await feed('?limit=1');
    assert.ok(page1.nextCursor);
    const page2 = await feed('?limit=1&cursor=' + encodeURIComponent(page1.nextCursor));
    assert.equal(page2.nextCursor, null);
    assert.deepEqual([...page1.posts, ...page2.posts].map(p => p.id), [followed.id, own.id].sort().reverse());
    await request('GET', '/posts/feed?cursor=invalid', 400, { token });
    await request('GET', '/posts/feed?limit=100', 400, { token });
    await UserModel.findByIdAndUpdate(author.user.id, { isFrozen: true });
    assert.deepEqual((await feed()).posts.map(p => p.id), [own.id]);
    await UserModel.findByIdAndUpdate(author.user.id, { isFrozen: false });
    await request('DELETE', follow, 200, { token });
    assert.deepEqual((await feed()).posts.map(p => p.id), [own.id]);
  });

  await t.test('notifications collection, defaults, validation and unique ID', async () => {
    assert.equal((await mongoose.connection.db.listCollections({ name: 'notifications' }).toArray()).length, 1);
    const alert = { recipient_id: viewer.user.id, sender_id: author.user.id, target_id: own.id, type: 'comment' };
    const row = await NotificationModel.create(alert);
    const saved = await NotificationModel.findOne({ notification_id: row.notification_id }).lean();
    assert.ok(saved.created_at instanceof Date);
    assert.equal(saved.is_read, false);
    assert.deepEqual([saved.recipient_id, saved.sender_id, saved.target_id].map(String),
      [viewer.user.id, author.user.id, own.id]);
    await assert.rejects(NotificationModel.create({ ...alert, notification_id: row.notification_id }), { code: 11000 });
    await assert.rejects(NotificationModel.create({ ...alert, type: 'invalid' }), { name: 'ValidationError' });
    await assert.rejects(NotificationModel.create({ type: 'follow' }), { name: 'ValidationError' });
    await NotificationModel.updateOne({ notification_id: row.notification_id }, { is_read: true });
    assert.equal((await NotificationModel.findById(row._id)).is_read, true);
  });

  await t.test('login alerts follow the active devices of one account', async (t) => {
    const firebase = initializeApp({ projectId: 'local-integration' }, 'notifications');
    t.after(() => deleteApp(firebase));
    const deliveries = [];
    const send = t.mock.method(getMessaging(firebase), 'sendEachForMulticast', async (message) => {
      deliveries.push(message);
      return { successCount: message.tokens.length, failureCount: 0, responses: [] };
    });
    const login = (FCM, user = viewer) => request('POST', '/auth/login', 200, {
      body: { ...credentials.get(user.user.email), FCM }
    });
    const filter = { type: 'login', recipient_id: viewer.user.id };
    await login('foreign-device', outsider);
    const phone = await login('phone-token');
    assert.equal(deliveries.length, 0);
    const rotated = await request('POST', '/auth/refresh-token', 200, { body: { refreshToken: phone.refreshToken } });
    const before = await NotificationModel.countDocuments(filter);
    const laptop = await login('laptop-token');
    assert.deepEqual(deliveries.map(m => m.tokens), [['phone-token']]);
    const saved = await NotificationModel.findOne({ ...filter, notification_id: deliveries[0].data.notification_id });
    assert.equal(saved.is_read, false);
    assert.equal(String(saved.sender_id), viewer.user.id);
    assert.equal(String(saved.target_id), viewer.user.id);
    assert.equal(await NotificationModel.countDocuments(filter), before + 1);

    await login('laptop-token');
    assert.deepEqual(deliveries.at(-1).tokens, ['phone-token']);
    await request('POST', '/auth/logout', 200, { body: { refreshToken: rotated.refreshToken } });
    await login(undefined);
    assert.deepEqual(deliveries.at(-1).tokens, ['laptop-token']);
    const count = await NotificationModel.countDocuments(filter);
    await request('POST', '/auth/login', 401, {
      body: { email: viewer.user.email, password: 'incorrect-password', FCM: 'wrong' }
    });
    assert.equal(await NotificationModel.countDocuments(filter), count);
    await request('POST', '/auth/login', 400, { body: { ...credentials.get(viewer.user.email), FCM: ' ' } });
    send.mock.mockImplementationOnce(async () => { throw new Error('FCM unavailable'); });
    await login('tablet-token');
    assert.equal(await NotificationModel.countDocuments(filter), count + 1);
    await request('POST', '/auth/logout', 200, { body: { refreshToken: laptop.refreshToken } });

    t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({
      getPayload: () => ({ sub: 'google-test', email: 'google@example.test', email_verified: true })
    }));
    const googleLogin = FCM => request('POST', '/auth/google-signin', 200, {
      body: { idToken: 'local-identity-token-for-test', FCM }
    });
    await googleLogin('google-device-1');
    const google = await googleLogin('google-device-2');
    assert.deepEqual(deliveries.at(-1).tokens, ['google-device-1']);
    assert.equal(await NotificationModel.countDocuments({ recipient_id: google.user.id, type: 'login' }), 2);
  });

  await t.test('nested comments, reply recipients, ownership and cascading deletion', async () => {
    const path = '/posts/' + own.id + '/comments';
    const add = (actor, content, parent_id) => request('POST', path, 201, { token: actor.accessToken, body: { content, parent_id } });
    const inbox = actor => request('GET', '/notifications', 200, { token: actor.accessToken });
    const replies = id => request('GET', '/comments/' + id + '/replies', 200, { token });
    const root = await add(author, 'first');
    const child = await add(outsider, 'reply', root.id);
    const grandchild = await add(viewer, 'nested reply', child.id);
    const sibling = await add(author, 'replying to myself', root.id);
    const otherRoot = await add(viewer, 'my own post');
    assert.equal(root.post_id, own.id);
    assert.equal(root.parent_id, null);
    assert.equal(child.parent_id, root.id);
    assert.deepEqual((await request('GET', path, 200, { token })).map(x => x.id), [root.id, otherRoot.id]);
    assert.deepEqual((await replies(root.id)).map(x => x.id), [child.id, sibling.id]);
    assert.deepEqual((await replies(child.id)).map(x => x.id), [grandchild.id]);
    assert.deepEqual(await replies(grandchild.id), []);
    const alerts = (await Promise.all([viewer, author, outsider].map(inbox))).flatMap(x => x.notifications);
    for (const [comment, from, to, type] of [[root, author, viewer, 'comment'], [child, outsider, author, 'reply'], [grandchild, viewer, outsider, 'reply']]) {
      const matching = alerts.filter(a => a.comment_id === comment.id);
      assert.equal(matching.length, 1);
      assert.deepEqual([matching[0].sender_id, matching[0].recipient_id, matching[0].type, matching[0].is_seen],
        [from.user.id, to.user.id, type, false]);
    }
    assert.ok(!alerts.some(a => [otherRoot.id, sibling.id].includes(a.comment_id)));
    await request('POST', '/posts/' + followed.id + '/comments', 404, { token, body: { parent_id: root.id, content: 'wrong post' } });
    await request('POST', path, 400, { token, body: { parent_id: 'bad', content: 'invalid' } });
    await request('PATCH', '/comments/' + child.id, 403, { token, body: { content: 'post owner editing' } });
    assert.equal((await request('PATCH', '/comments/' + child.id, 200, {
      token: outsider.accessToken, body: { content: 'edited' }
    })).content, 'edited');
    await request('DELETE', '/comments/' + child.id, 403, { token: author.accessToken });
    await request('DELETE', '/comments/' + child.id, 200, { token });
    assert.deepEqual((await replies(root.id)).map(x => x.id), [sibling.id]);
    for (const id of [child.id, grandchild.id]) await request('GET', '/comments/' + id, 404, { token });
    assert.equal(await NotificationModel.countDocuments({ comment_id: { $in: [child.id, grandchild.id] } }), 0);
    await request('DELETE', '/comments/' + root.id, 200, { token: author.accessToken });
    await request('GET', '/comments/' + sibling.id, 404, { token });
    assert.deepEqual((await request('GET', path, 200, { token })).map(x => x.id), [otherRoot.id]);
    assert.equal(await NotificationModel.countDocuments({ comment_id: root.id }), 0);
  });

  await t.test('recipient-only inbox, seen marks and manual deletion', async () => {
    await request('GET', '/notifications', 401);
    await request('PATCH', '/notifications/seen', 200, { token });
    const add = () => request('POST', '/posts/' + own.id + '/comments', 201, { token: author.accessToken, body: { content: 'alert' } });
    const first = await add();
    await add();
    const list = () => request('GET', '/notifications', 200, { token });
    let result = await list();
    assert.equal(result.unseen_count, 2);
    assert.ok(result.notifications.every(a => a.recipient_id === viewer.user.id));
    const id = result.notifications.find(a => a.comment_id === first.id).notification_id;
    const path = '/notifications/' + id;
    await request('PATCH', path + '/seen', 404, { token: author.accessToken });
    await request('DELETE', path, 404, { token: author.accessToken });
    await request('PATCH', path + '/seen', 200, { token });
    await request('PATCH', path + '/seen', 200, { token });
    result = await list();
    assert.equal(result.unseen_count, 1);
    assert.equal(result.notifications.find(a => a.notification_id === id).is_read, true);
    assert.equal((await request('PATCH', '/notifications/seen', 200, { token })).updated, 1);
    assert.equal((await list()).unseen_count, 0);
    await request('DELETE', path, 200, { token });
    await request('DELETE', path, 404, { token });
    assert.ok(!(await list()).notifications.some(a => a.notification_id === id));
    await request('GET', '/comments/' + first.id, 200, { token });
  });

  await t.test('old comments and read flags survive migration', async () => {
    const { CommentModel } = await import('../dist/DB/model/comment.model.js');
    const oid = new mongoose.Types.ObjectId(own.id);
    const actor = new mongoose.Types.ObjectId(viewer.user.id);
    const legacy = await CommentModel.collection.insertOne({ postId: oid, userId: actor, content: 'old format', createdAt: new Date() });
    const notificationId = new mongoose.Types.ObjectId();
    await NotificationModel.collection.insertOne({ notification_id: notificationId, type: 'login', recipient_id: actor,
      sender_id: actor, target_id: actor, is_read: true, created_at: new Date() });
    await bootstrapDB();
    await bootstrapDB();
    const rows = await request('GET', '/posts/' + own.id + '/comments', 200, { token });
    assert.ok(rows.some(row => row.id === String(legacy.insertedId) && row.parent_id === null));
    assert.equal((await NotificationModel.findOne({ notification_id: notificationId }).lean()).is_seen, true);
  });

  await t.test('reply creation racing deletion leaves no orphan comments or notifications', async () => {
    const { CommentModel } = await import('../dist/DB/model/comment.model.js');
    const post = await request('POST', '/posts', 201, { token, body: { content: 'race' } });
    const path = '/posts/' + post.id + '/comments';
    const root = await request('POST', path, 201, { token: author.accessToken, body: { content: 'root' } });
    const race = async (parent, deletePath) => {
      const writes = Array.from({ length: 8 }, () => fetch(base + path, { method: 'POST',
        headers: { Authorization: 'Bearer ' + outsider.accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'concurrent', parent_id: parent }) }));
      const [responses] = await Promise.all([Promise.all(writes), request('DELETE', deletePath, 200, { token })]);
      assert.ok(responses.every(r => [201, 404].includes(r.status)));
      assert.equal(await CommentModel.countDocuments({ post_id: post.id }), 0);
      assert.equal(await NotificationModel.countDocuments({ target_id: post.id }), 0);
    };
    await race(root.id, '/comments/' + root.id);
    await race(null, '/posts/' + post.id);
  });

  await t.test('one concurrent refresh wins and logout closes the active session', async () => {
    const refresh = await Promise.all([1, 2].map(() => fetch(base + '/auth/refresh-token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: viewer.refreshToken })
    })));
    assert.deepEqual(refresh.map(r => r.status).sort(), [200, 401]);
    const tokens = (await refresh.find(r => r.ok).json()).data;
    await request('POST', '/auth/logout', 200, { body: { refreshToken: tokens.refreshToken } });
    await request('GET', '/posts/feed', 401, { token: tokens.accessToken });
    await request('POST', '/auth/refresh-token', 401, { body: { refreshToken: tokens.refreshToken } });
  });
});
