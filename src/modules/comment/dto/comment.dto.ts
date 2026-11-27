export interface CreateCommentDto { content: string; parent_id?: string | null; }
export interface UpdateCommentDto { content?: string; }
