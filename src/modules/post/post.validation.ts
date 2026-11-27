import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
export const postIdSchema = z.object({ postId: objectId });
export const createPostSchema = z.object({
  content: z.string().trim().min(1).max(5000)
});
export const updatePostSchema = z.object({
  content: z.string().trim().min(1).max(5000).optional()
}).refine((data) => Object.keys(data).length > 0, 'Provide content to update');

// A timestamp and ID keep the page boundary stable when posts share a millisecond.
const feedCursor = z.string().transform((value) => value.split(','))
  .pipe(z.tuple([z.string().datetime(), objectId]))
  .transform(([createdAt, id]) => ({ createdAt: new Date(createdAt), id }));

export const feedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: feedCursor.optional()
});
export type FeedQuery = z.infer<typeof feedQuerySchema>;
