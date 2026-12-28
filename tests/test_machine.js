/**
 * Machine screen tests (#42). Loaded by test_app.js, which provides the Classic harness.
 * These pin the writes, waits and readout text of the Classic controls, so moving the logic cannot change them.
 */
import assert from 'node:assert/strict';

export default function register(test, createAppHarness) {
  // A connected app that records writes, reads and waits in order, with failable I/O.
  function rig() {
    const h = createAppHarness();
    const state = h.getState();
    const el = h.getEl();
    state.isConnected = true;
    const trace = [];
    const r = {
      h, state, el, trace, fail: false, reply: [0x00],
      toast: () => el.toast.textContent,
      take: () => trace.splice(0),
      rx: (name, bytes) => h.ctx.handleRawCharacteristicBytes(h.eval('BLE_UUIDS')[name], new Uint8Array(bytes))
    };
    h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
      if (r.fail) throw new Error('boom');
      trace.push(`${uuid.substring(4, 8)}:${h.ctx.bytesToHexNoSpaces(bytes)}`);
    };
    h.ctx.readBleCharacteristic = async (uuid) => {
      if (r.fail) throw new Error('boom');
      trace.push(`read ${uuid.substring(4, 8)}`);
      return new Uint8Array(r.reply);
    };
    h.ctx.setTimeout = (fn, ms) => {
      if (ms !== 3400) trace.push(`wait ${ms}`); // 3400 is the toast timer
      fn();
      return 1;
    };
    return r;
  }

  test('Machine [#42]: every control refuses while disconnected', async () => {
    const r = rig();
    r.state.isConnected = false;
    const { ctx } = r.h;
    for (const name of [
      'scheduleHardwareBrew', 'readScheduledBrew', 'readUserSettings', 'writeStandbyDelay', 'writeWaterHardness',
      'readCapsuleStock', 'writeCapsuleStock', 'disableCapsuleStock', 'readStockThreshold', 'writeStockThreshold',
      'readErrorLogSlot'
    ]) {
      r.el.toast.textContent = '';
      await ctx[name]();
      assert.equal(r.toast(), 'Please connect to the machine first!', name);
    }
    assert.deepEqual(r.trace, []);
  });

  test('Machine [#42]: a scheduled brew writes the timer; a custom one loads the recipe first', async () => {
    const r = rig();
    r.state.selectedTemp = 0;
    r.el.selectScheduleDrink.value = '1';
    r.el.selectScheduleDelay.value = '900';
    await r.h.ctx.scheduleHardwareBrew();
    assert.deepEqual(r.take(), ['3a42:03050704000003840001']);
    assert.equal(r.el.badgeScheduleStatus.textContent, 'In 15m');
    assert.equal(r.toast(), 'Scheduled brew on machine in 15 min!');

    Object.assign(r.state, { customCoffeeMl: 40, customWaterMl: 160, customSequence: 'water-first', selectedTemp: 2 });
    r.el.selectScheduleDrink.value = '7';
    r.el.selectScheduleDelay.value = '60';
    await r.h.ctx.scheduleHardwareBrew();
    assert.deepEqual(r.take(), ['3a42:01100800000200A0010028', 'wait 250', '3a42:030507040000003C0207']);

    r.fail = true;
    r.el.badgeScheduleStatus.textContent = 'Idle';
    await r.h.ctx.scheduleHardwareBrew();
    assert.equal(r.toast(), 'Schedule error: boom');
    assert.equal(r.el.badgeScheduleStatus.textContent, 'Idle');
  });

  test('Machine [#42]: the schedule badge follows the timer read, the status bit and a stop', async () => {
    const r = rig();
    const badge = () => r.el.badgeScheduleStatus.textContent;
    const status = (active) => r.rx('CHAR_MACHINE_STATUS', [0x00, 0x02, 0x00, active ? 0x10 : 0x00, 0x00, 0x02]);
    status(true);
    assert.equal(badge(), 'Timer Active');
    r.reply = [0x00, 0x00, 0x00, 0x3d, 0x00, 0x05]; // 61 s
    await r.h.ctx.readScheduledBrew();
    assert.deepEqual(r.take(), ['read 3a32']);
    assert.equal(badge(), 'In 2m (0x05)');
    assert.equal(r.toast(), 'Scheduled brew active: 2 min remaining');
    status(true);
    assert.equal(badge(), 'In 2m (0x05)');
    status(false);
    assert.equal(badge(), 'Idle');
    r.rx('CHAR_SCHEDULE', [0, 0, 0, 0, 0, 0]);
    assert.equal(badge(), 'No Timer');
    r.rx('CHAR_MACHINE_STATUS', [0x00, 0x02]); // no schedule bit in a short status
    assert.equal(badge(), 'No Timer');
  });

  test('Machine [#42]: auto-off and hardness write one field each; incoming settings fill the selects', async () => {
    const r = rig();
    r.el.selectStandbyDelay.value = '7200';
    await r.h.ctx.writeStandbyDelay();
    assert.equal(r.toast(), 'Auto-off timer set to 120 min!');
    r.el.selectWaterHardness.value = '4';
    await r.h.ctx.writeWaterHardness();
    assert.equal(r.toast(), 'Water hardness set to Level 4!');
    assert.deepEqual(r.take(), ['3a44:1C20FF', '3a44:FFFF04']);

    r.reply = [0x07, 0x08, 0x02];
    await r.h.ctx.readUserSettings();
    assert.equal(r.toast(), 'Read Standby & Water Hardness from machine');
    assert.equal(r.el.selectStandbyDelay.value, '1800');
    assert.equal(r.el.selectWaterHardness.value, '2');
    r.rx('CHAR_USER_SETTINGS', [0x00, 0x2a, 0x09]); // unknown values leave the selects
    assert.equal(r.el.selectStandbyDelay.value, '1800');
    assert.equal(r.el.selectWaterHardness.value, '2');

    r.fail = true;
    await r.h.ctx.writeStandbyDelay();
    assert.equal(r.toast(), 'Error: boom');
  });

  test('Machine [#42]: stock and threshold inputs clamp, reads report, a failed write shows nothing as saved', async () => {
    const r = rig();
    r.el.inputStockCount.value = '';
    await r.h.ctx.writeCapsuleStock();
    assert.equal(r.toast(), 'Capsule stock set to 0 (Nespresso LED ON)!');
    r.el.inputStockCount.value = '-5';
    await r.h.ctx.writeCapsuleStock();
    r.el.inputStockCount.value = '42';
    await r.h.ctx.writeCapsuleStock();
    assert.equal(r.toast(), 'Capsule stock set to 42!');
    r.el.inputStockThreshold.value = '';
    await r.h.ctx.writeStockThreshold();
    assert.equal(r.toast(), 'Low-stock warning threshold set to 10!');
    r.el.inputStockThreshold.value = '2000';
    await r.h.ctx.writeStockThreshold();
    assert.equal(r.el.inputStockThreshold.value, '1000');
    assert.deepEqual(r.take(), ['3a15:0000', '3a15:0000', '3a15:002A', '3a25:000A', '3a25:03E8']);

    r.reply = [0x00, 0x11];
    await r.h.ctx.readCapsuleStock();
    assert.equal(r.toast(), 'Capsule stock: 17 capsules');
    await r.h.ctx.readStockThreshold();
    assert.equal(r.toast(), 'Low-stock threshold: 17 capsules');
    r.reply = [0xff, 0xff];
    await r.h.ctx.readCapsuleStock();
    assert.equal(r.toast(), 'Capsule stock tracking is disabled (0xFFFF)');
    await r.h.ctx.readStockThreshold();
    assert.equal(r.toast(), 'Low-stock alert is disabled');

    r.fail = true;
    r.el.inputStockCount.value = '5000';
    await r.h.ctx.writeCapsuleStock();
    assert.equal(r.toast(), 'Error: boom');
    assert.equal(r.el.inputStockCount.value, '1000');
    assert.equal(r.state.capsuleStock, null);
    assert.equal(r.el.valStockCounter.textContent, 'Disabled');
  });

  test('Machine [#42]: the stock step chips change the typed count, else the stored one, within 0..1000', async () => {
    const h = createAppHarness({ skipBoot: true });
    const chips = ['-10', '10', '50'].map((delta) => {
      const chip = h.doc.createElement('button');
      chip.dataset.stockDelta = delta;
      return chip;
    });
    h.rootGroups.set('.stock-step-chip', chips);
    h.eval('initListeners()');
    const input = h.getEl().inputStockCount;
    const press = async (i, typed) => {
      input.value = typed;
      await chips[i].dispatchEvent('click');
      return input.value;
    };
    assert.equal(await press(0, '5'), '0');
    assert.equal(await press(2, '980'), '1000');
    assert.equal(await press(1, ''), '10');
    h.getState().capsuleStock = 30;
    assert.equal(await press(1, ''), '40');
  });

  test('Machine [#42]: stock gauge width and level follow the count and the threshold', () => {
    const r = rig();
    const gauge = () => [r.el.stockGaugeFill.style.width, r.el.stockGaugeFill.className, r.el.badgeStockStatus.textContent];
    r.rx('CHAR_STOCK', [0x00, 0x32]); // 50 of a 100 scale
    assert.deepEqual(gauge(), ['50%', 'stock-gauge-fill stock-ok', '50 left']);
    r.rx('CHAR_STOCK', [0x00, 0x01]);
    assert.deepEqual(gauge(), ['4%', 'stock-gauge-fill stock-ok', '1 left']);
    r.rx('CHAR_STOCK_THRESHOLD', [0x00, 0x32]); // 50: the scale becomes 4 x threshold
    r.rx('CHAR_STOCK', [0x00, 0x28]);
    assert.deepEqual(gauge(), ['20%', 'stock-gauge-fill stock-low', '40 left • Low Alert']);
    r.rx('CHAR_STOCK', [0x00, 0x00]);
    assert.deepEqual(gauge(), ['0%', 'stock-gauge-fill stock-empty', '0 left • LED ON']);
  });

  test('Machine [#42]: fault history selects the slot, waits, then reads it', async () => {
    const r = rig();
    r.el.selectErrorSlot.value = '12';
    r.reply = [0x07, 0x30, 0x02];
    await r.h.ctx.readErrorLogSlot();
    assert.deepEqual(r.take(), ['3a13:09', 'wait 80', 'read 3a23']);
    assert.equal(r.el.valFaultRecord.textContent, 'Slot 9: #7 ERROR (sub 0x02)');
    assert.equal(r.toast(), 'Slot 9: #7 ERROR (sub 0x02)');
    r.fail = true;
    await r.h.ctx.readErrorLogSlot();
    assert.equal(r.toast(), 'Fault log error: boom');
  });

  test('Machine [#42]: the pairing readout shows the auth state and the stock', () => {
    const r = rig();
    const chip = () => r.el.chipPairingState.textContent;
    r.rx('CHAR_MACHINE_STATUS', [0x20, 0x02]); // pairing state 1
    assert.equal(chip(), 'Unpaired (1)');
    r.rx('CHAR_AUTH_TYPE', [0x02]);
    assert.equal(chip(), 'Auth OK (2)');
    r.rx('CHAR_STOCK', [0x00, 0x0c]);
    assert.equal(chip(), 'Auth OK • 12');
    r.rx('CHAR_MACHINE_STATUS', [0x40, 0x02]);
    assert.equal(chip(), 'Auth OK • 12');
  });

  test('Machine [#42]: a rejected command takes over the LED banner until the next telemetry', () => {
    const r = rig();
    r.rx('CHAR_MACHINE_STATUS', [0x00, 0x02, 0x00, 0x00, 0x00, 0x02]);
    r.rx('CHAR_CMD_RESPONSE', [0, 0, 0, 0x24, 0x04]);
    assert.equal(r.el.ledBannerTitle.textContent, 'Brew Command Rejected by Machine');
    assert.equal(r.el.ledBannerDesc.textContent, 'Obstacle detected in slider or brewing unit!');
    assert.equal(r.el.ledTelematicsBanner.classList.contains('led-state-err'), true);
    r.rx('CHAR_SLIDER', [0x02]);
    assert.equal(r.el.ledBannerTitle.textContent, 'Steady Lights — Machine is Ready');
    assert.equal(r.el.ledTelematicsBanner.classList.contains('led-state-err'), false);
  });
}
