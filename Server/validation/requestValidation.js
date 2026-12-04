export function validateRequest(parser, source = 'body') {
  if (typeof parser !== 'function') {
    throw new TypeError('validateRequest requires a parser function');
  }

  return function requestValidation(req, res, next) {
    try {
      req.validated ??= {};
      req.validated[source] = parser(req[source]);
      return next();
    } catch (error) {
      return next({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: Array.isArray(error.details) ? error.details : undefined,
      });
    }
  };
}

export function validationError(details) {
  const error = new Error('Validation failed');
  error.details = details;
  return error;
}
