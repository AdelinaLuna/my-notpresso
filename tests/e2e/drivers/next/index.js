// Page driver for the new UI at `/`. Same method names as drivers/classic.js, one file per view so
// porting tickets do not collide: replace that file's notPorted() entries with real methods.
import { shell } from './shell.js';
import { brew } from './brew.js';
import { craft } from './craft.js';
import { saved } from './saved.js';
import { machine } from './machine.js';
import { maintenance } from './maintenance.js';
import { settings } from './settings.js';

export function nextUi(page, fake) {
  return Object.assign({}, ...[shell, brew, craft, saved, machine, maintenance, settings].map((part) => part(page, fake)));
}
