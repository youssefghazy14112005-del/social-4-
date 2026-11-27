import type { ErrorRequestHandler } from 'express';
import type { IError } from '../common/interface/error.interface.js';

export const globalErrorHandling: ErrorRequestHandler = (error: IError, _req, res, next) => {
  if (res.headersSent) return next(error);

  const invalidData = error.name === 'CastError' || error.name === 'ValidationError';
  const status = error.status ?? (error.code === 11000 ? 409 : invalidData ? 400 : 500);
  if (status >= 500) console.error(error);

  const development = process.env.NODE_ENV === 'development';
  const hideDetails = status >= 500 && !development;
  const message = error.code === 11000 ? 'A record with this value already exists' : error.message;
  res.status(status).json({
    error_message: hideDetails ? 'Internal server error' : message,
    error: hideDetails ? 'Error' : error.name,
    ...(development ? { cause: error.cause, stack: error.stack } : {})
  });
};
