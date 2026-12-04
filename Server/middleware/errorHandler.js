export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  const status = Number.isInteger(error.status) ? error.status : 500;
  const code = status >= 500
    ? 'INTERNAL_ERROR'
    : error.code || (status === 400 ? 'VALIDATION_ERROR' : 'REQUEST_ERROR');
  const message = status < 500 && error.message
    ? error.message
    : status === 500
      ? 'An unexpected error occurred'
      : 'The request could not be completed';

  const body = { error: { code, message } };
  if (Array.isArray(error.details)) body.error.details = error.details;
  res.status(status).json(body);
}
