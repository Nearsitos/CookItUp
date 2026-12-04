import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../middleware/errorHandler.js';

function response() {
  return {
    headersSent: false,
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
}

describe('error handler', () => {
  it('returns the shared JSON error envelope and validation details', () => {
    const res = response();
    errorHandler({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: [{ field: 'name', message: 'Required' }],
    }, {}, res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: [{ field: 'name', message: 'Required' }],
      },
    });
  });

  it('hides unexpected internal error details', () => {
    const res = response();
    errorHandler(new Error('database password leaked'), {}, res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });

  it('does not expose database error codes on 500 responses', () => {
    const res = response();
    errorHandler({ status: 500, code: 'ER_ACCESS_DENIED_ERROR', message: 'private database detail' }, {}, res, vi.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });

  it('forwards errors after headers have been sent', () => {
    const res = response();
    const error = new Error('late');
    const next = vi.fn();
    res.headersSent = true;
    errorHandler(error, {}, res, next);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(error);
  });
});
