# Social Media App API

TypeScript and Express API backed by MongoDB. Redis stores authentication sessions and verification codes. Signed-in users can manage profiles and posts, follow accounts, comment, and read a personalized feed.

## Run locally

1. Use Node.js 20 or newer and start MongoDB and Redis.
2. Copy `.env.development.example` to `.env.development`. Set independent access and refresh signing secrets. For each secret, run `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. For the 32-byte `ENC_KEY`, use the same command with `randomBytes(16)`. Set `APP_EMAIL` and `APP_PASSWORD` to the Gmail sender and app password for OTP delivery. Google sign-in also needs `WEB_CLIENT_IDS`.
3. Run `npm ci` once, then `npm run dev`.
4. Check `http://localhost:9000/health`.

The API uses bearer access tokens for the user, post, and comment routes. In Postman, set `baseUrl` and `accessToken`; create a post first and then use its saved `postId` for the comment requests.

## Post routes

| Method | Route | Behavior |
| --- | --- | --- |
| POST | `/api/v1/posts` | Create a post for the signed-in user (`content`) |
| GET | `/api/v1/posts` | List the signed-in user's posts |
| GET | `/api/v1/posts/feed` | List own posts and followed accounts’ posts, newest first |
| GET | `/api/v1/posts/:postId` | Retrieve a post by ID |
| PATCH | `/api/v1/posts/:postId` | Update the owner's post (`content`) |
| DELETE | `/api/v1/posts/:postId` | Delete the owner's post |

## Comment routes

| Method | Route | Behavior |
| --- | --- | --- |
| POST | `/api/v1/posts/:postId/comments` | Create a main comment with `content`, or reply by including `parent_id` |
| GET | `/api/v1/posts/:postId/comments` | List main comments (parent is null) |
| GET | `/api/v1/comments/:commentId/replies` | List direct replies. Use a reply ID to read the next level |
| GET | `/api/v1/comments/:commentId` | Retrieve a comment by ID |
| PATCH | `/api/v1/comments/:commentId` | Update the comment owner's comment (`content`) |
| DELETE | `/api/v1/comments/:commentId` | Delete the comment, its reply subtree and related alerts if the user owns the comment or post |

## Following feed

`GET /api/v1/posts/feed?limit=20` returns `data.posts` and `data.nextCursor`. Pass that cursor as the URL-encoded `cursor` query parameter for the next page. A null cursor marks the last page. The default limit is 20 and the maximum is 50. The feed excludes frozen or deleted authors and uses the post ID to break timestamp ties.

## Notifications collection

Startup initializes `notifications` and its indexes. The model is in `src/DB/model/notification.model.ts`. A successful password or Google login creates an unread login alert. Refreshing a token continues the same session.

| Field | Stored value |
| --- | --- |
| `notification_id` | Unique, generated ObjectId |
| `recipient_id` | Recipient’s User ObjectId |
| `sender_id` | Acting user’s User ObjectId |
| `type` | `follow`, `comment`, `reply`, or `login` |
| `target_id` | User ObjectId for a login or follow, Post ObjectId for a comment or reply |
| `comment_id` | Source comment or reply for a conversation alert |
| `is_seen` | Boolean, initially false |
| `is_read` | Kept in sync with `is_seen` for older clients |
| `created_at` | Creation date set by the application |

Password and Google sign-in accept an optional `FCM` field with the device’s registration token. The token stays with the Redis session through refresh and expires with that session. To enable device delivery, set `FIREBASE_PUSH_ENABLED=true` and configure Firebase Application Default Credentials for your project (for local development, point `GOOGLE_APPLICATION_CREDENTIALS` at your service-account file outside the repository). Each other registered device in the account’s active sessions receives one push attempt per login. Push delivery errors are logged separately from authentication.

## Notification routes

All routes use the signed-in recipient’s bearer token. Creating a main comment notifies the post owner. Creating a reply notifies the direct parent’s author. Both skip self-notifications. Removing a post also removes its comments and their alerts.

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/api/v1/notifications` | Return `data.notifications` (newest first) and `data.unseen_count` |
| PATCH | `/api/v1/notifications/:notificationId/seen` | Mark one alert as seen when opened |
| PATCH | `/api/v1/notifications/seen` | Mark all of the recipient’s alerts as seen |
| DELETE | `/api/v1/notifications/:notificationId` | Delete one alert using its `notification_id` |

## Integration tests

With local MongoDB and Redis running, use `npm run test:integration`. Set `TEST_MONGO_PORT` or `TEST_REDIS_PORT` for custom ports. The suite uses a new temporary MongoDB database, captures verification emails in-process, and exercises the API over HTTP.
