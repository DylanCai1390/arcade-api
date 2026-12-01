import { zValidator } from '@hono/zod-validator';

export function validate(target, schema) {
  return zValidator(target, schema, (result, c) => {
    if (!result.success) {
      return c.json({ error: result.error.issues[0].message }, 400);
    }
  });
}
