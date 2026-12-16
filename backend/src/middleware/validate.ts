import type { RequestHandler } from 'express';
import type { ZodTypeAny } from 'zod';

type Parts = { body?: ZodTypeAny; query?: ZodTypeAny; params?: ZodTypeAny };

/** Validates and replaces req.body / req.query / req.params with the parsed (normalised) values. */
export const validate =
  (parts: Parts): RequestHandler =>
  (req, _res, next) => {
    try {
      if (parts.params) req.params = parts.params.parse(req.params);
      if (parts.query) Object.defineProperty(req, 'query', { value: parts.query.parse(req.query), writable: true });
      if (parts.body) req.body = parts.body.parse(req.body ?? {});
      next();
    } catch (e) {
      next(e);
    }
  };
