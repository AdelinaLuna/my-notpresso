import { installFakeMachine } from './fake-en350g.js';
import { currentUi } from '../drivers/current.js';

/** Installs the fake machine, opens the app at `/`, returns the page driver and machine handle. */
export async function openApp(page, machineOptions = {}) {
  const machine = await installFakeMachine(page, machineOptions);
  const ui = currentUi(page, machine);
  await ui.open();
  return { ui, machine };
}
