import { describe, expect, it, vi } from 'vitest';
import { validateRequest, validationError } from '../validation/requestValidation.js';

describe('request validation infrastructure', () => {
  it('stores parsed validated input under its source name', () => {
    const req = { body: { name: '  rice  ' } };
    const next = vi.fn();
    const middleware = validateRequest((body) => ({ name: body.name.trim() }));
    middleware(req, {}, next);

    expect(req.validated).toEqual({ body: { name: 'rice' } });
    expect(next).toHaveBeenCalledWith();
  });

  it('forwards structured validation failures through the error middleware path', () => {
    const req = { params: { id: '' } };
    const next = vi.fn();
    const middleware = validateRequest(() => {
      throw validationError([{ field: 'id', message: 'Required' }]);
    }, 'params');
    middleware(req, {}, next);

    expect(next).toHaveBeenCalledWith({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: [{ field: 'id', message: 'Required' }],
    });
  });

  it('requires a parser function', () => {
    expect(() => validateRequest(null)).toThrow(/requires a parser function/);
  });
});
