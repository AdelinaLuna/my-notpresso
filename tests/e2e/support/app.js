import { test } from '@playwright/test';
import { installFakeMachine } from './fake-en350g.js';
import { classicUi } from '../drivers/classic.js';
import { nextUi } from '../drivers/next/index.js';

const DRIVERS = { classic: classicUi, next: nextUi };

/** Installs the fake machine, opens the project's UI, returns its page driver and the machine handle. */
export async function openApp(page, machineOptions = {}) {
  const machine = await installFakeMachine(page, machineOptions);
  const ui = DRIVERS[test.info().project.metadata.ui](page, machine);
  await ui.open();
  return { ui, machine };
}
