import { test } from '@playwright/test';

/** Driver methods for behaviour the new UI does not have yet: a scenario that reaches one is skipped. */
export const notPorted = (ticket, names) => Object.fromEntries(names.map((name) => [
  name,
  async () => test.skip(true, `Not ported to the new UI yet: #${ticket}`),
]));
