/**
 * Brew workflow tests (#39). Loaded by test_app.js, which provides the Classic harness.
 * These pin the writes, waits and sheet text of every workflow, so moving the logic cannot change them.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

export default function register(test, createAppHarness) {
  // A connected app that records writes and timeouts in order, with failable writes.
  function rig() {
    const h = createAppHarness();
    const state = h.getState();
    const el = h.getEl();
    state.isConnected = true;
    const trace = [];
    const r = {
      h, state, el, trace, fail: false,
      writes: () => trace.filter((t) => !t.startsWith('wait ')),
      toast: () => el.toast.textContent,
      open: () => !el.brewModal.classList.contains('hidden'),
      soakShown: () => !el.soakControlBox.classList.contains('hidden'),
      title: () => el.brewModalTitle.textContent,
      sub: () => el.brewModalSub.textContent,
      tick: () => Array.from(h.activeIntervals.values()).at(-1).fn(),
      // Fires the running brew interval as if `sec` seconds had passed.
      elapse: (sec) => {
        state.brewStartTime = Date.now() - sec * 1000;
        return Array.from(h.activeIntervals.values()).at(-1).fn();
      },
      status: (prev, next, tankEmpty = false) => h.ctx.handleWorkflowStatusUpdate(prev, next, tankEmpty),
      click: (name) => el[name].dispatchEvent('click'),
      settle: () => new Promise((resolve) => setImmediate(resolve))
    };
    h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
      if (r.fail) throw new Error('boom');
      trace.push(h.ctx.bytesToHexNoSpaces(bytes));
    };
    h.ctx.setTimeout = (fn, ms) => {
      if (ms !== 3400) trace.push(`wait ${ms}`); // 3400 is the toast timer
      fn();
      return 1;
    };
    return r;
  }

  test('Brew [#39]: every workflow refuses to start while disconnected', async () => {
    const r = rig();
    r.state.isConnected = false;
    const { ctx } = r.h;
    const starts = [
      () => ctx.brewPreset('Espresso', 1, 0),
      () => ctx.brewCustomRecipe(40, 0),
      () => ctx.startWaterPauseSoakWorkflow(40, 60, 130, 2),
      () => ctx.startTwoStageBloomMacro(40, 60, 130, 2),
      () => ctx.startSystemRinseWorkflow()
    ];
    for (const start of starts) {
      r.el.toast.textContent = '';
      await start();
      assert.equal(r.toast(), 'Please connect to the machine first!');
    }
    assert.deepEqual(r.trace, []);
    assert.equal(r.state.activeWorkflow, null);
  });

  test('Brew [#39]: a preset shows its sheet with a duration per drink size, and a failed write does not', async () => {
    const r = rig();
    await r.h.ctx.brewPreset('Espresso', 1, 2);
    assert.deepEqual(r.writes(), ['03050704000000000201']);
    assert.equal(r.title(), 'Brewing Espresso');
    assert.equal(r.sub(), 'Temperature: Max ~90°C');
    assert.equal(r.open(), true);
    assert.equal(r.el.brewProgressBar.style.width, '0%');
    assert.equal(Array.from(r.h.activeIntervals.values()).at(-1).ms, 250);
    r.elapse(10);
    assert.equal(r.el.brewProgressBar.style.width, '40%');

    for (const [sizeCode, seconds] of [[0, 18], [1, 25], [2, 40], [5, 50], [4, 45], [7, 30]]) {
      await r.h.ctx.brewPreset('Drink', sizeCode, 0);
      assert.equal(r.state.brewDurationSec, seconds, `size ${sizeCode}`);
    }

    const failed = rig();
    failed.fail = true;
    await failed.h.ctx.brewPreset('Espresso', 1, 2);
    assert.equal(failed.toast(), 'Brew error: boom');
    assert.equal(failed.open(), false);
  });

  test('Brew [#39]: a custom recipe writes the recipe, waits 250 ms, then brews', async () => {
    const r = rig();
    await r.h.ctx.brewCustomRecipe(40, 160, { temp: 0, splitTemp: false });
    assert.deepEqual(r.trace, ['01100800000100280200A0', 'wait 250', '03050704000000000007']);
    assert.equal(r.title(), 'Brewing Custom (40ml + 160ml)');
    assert.equal(r.sub(), 'Temp: Hot ~85°C • Coffee → Water');
    assert.equal(r.state.brewDurationSec, 66);

    await r.h.ctx.brewCustomRecipe(15, 0, { temp: 2, splitTemp: false, seq: 'water-first' });
    assert.equal(r.state.brewDurationSec, 15);
    assert.equal(r.sub(), 'Temp: Max ~90°C • Water → Coffee');

    r.trace.length = 0;
    await r.h.ctx.brewCustomRecipe(0, 0);
    assert.equal(r.toast(), 'Set at least Coffee or Water volume above 0 ml!');
    assert.deepEqual(r.trace, []);

    // Which temperature a single-stage brew uses.
    const temp = async (coffeeMl, waterMl, options) => {
      r.trace.length = 0;
      await r.h.ctx.brewCustomRecipe(coffeeMl, waterMl, options);
      return r.writes().at(-1).slice(-4, -2);
    };
    assert.equal(await temp(0, 200, { temp: 0, coffeeTemp: 2, waterTemp: 1 }), '01', 'water only: water temp');
    assert.equal(await temp(40, 0, { temp: 0, coffeeTemp: 2, waterTemp: 1 }), '02', 'coffee only: coffee temp');
    assert.equal(await temp(40, 160, { temp: 0, splitTemp: false, coffeeTemp: 2, waterTemp: 1 }), '00', 'split off: single temp');
    assert.equal(await temp(40, 160, { temp: 0, coffeeTemp: 2, waterTemp: 2 }), '02', 'equal temps: coffee temp');

    r.fail = true;
    await r.h.ctx.brewCustomRecipe(40, 0);
    assert.equal(r.toast(), 'Error: boom');
  });

  const split = (r) => r.h.ctx.brewCustomRecipe(40, 160, { coffeeTemp: 2, waterTemp: 1, seq: 'coffee-first' });

  test('Brew [#39]: split-temp announces stage 2 and waits 350 ms after Ready before sending it', async () => {
    const r = rig();
    await split(r);
    assert.equal(r.title(), 'Stage 1/2: 40ml Coffee (Max ~90°C)');
    assert.equal(r.sub(), 'Next up automatically: Stage 2/2: 160ml Water (Warm ~80°C)');
    r.trace.length = 0;
    await r.status(2, 4);
    await r.status(4, 2);
    assert.deepEqual(r.trace, ['wait 350', '01100800000200A0000000', 'wait 250', '03050704000000000107']);
    assert.equal(r.title(), 'Stage 2/2: 160ml Water (Warm ~80°C)');
    assert.equal(r.open(), true);

    const failed = rig();
    failed.fail = true;
    await split(failed);
    assert.equal(failed.state.activeWorkflow, null);
    assert.equal(failed.toast(), 'Error: boom');
  });

  test('Brew [#39]: without notifications the fallback timer moves each workflow on', async () => {
    const two = rig();
    await split(two);
    two.trace.length = 0;
    await two.elapse(two.state.brewDurationSec + 36);
    assert.deepEqual(two.trace, ['01100800000200A0000000', 'wait 250', '03050704000000000107'], 'no settle delay');

    const single = rig();
    await single.h.ctx.brewPreset('Espresso', 1, 0);
    await single.elapse(24);
    assert.equal(single.open(), true);
    await single.elapse(26);
    assert.equal(single.open(), false);
    assert.equal(single.state.isBrewing, false);

    const bloom = rig();
    await bloom.h.ctx.startTwoStageBloomMacro(40, 60, 130, 2);
    await bloom.elapse(bloom.state.brewDurationSec + 36);
    assert.equal(bloom.state.activeWorkflow.soakStarted, true);
    assert.equal(bloom.title(), 'Soaking / Blooming Capsule (60s)');

    const rinse = rig();
    await rinse.h.ctx.startSystemRinseWorkflow();
    rinse.trace.length = 0;
    await rinse.elapse(rinse.state.brewDurationSec + 36);
    assert.deepEqual(rinse.trace, ['wait 400', '03050704000000000002']);
    assert.equal(rinse.title(), 'System Rinse (2/5)');
  });

  test('Brew [#39]: water-pause soak counts ml, soaks on tank-empty, and Resume flushes the rest', async () => {
    const r = rig();
    await r.h.ctx.startWaterPauseSoakWorkflow(40, 60, 130, 2);
    assert.deepEqual(r.trace, ['0110080000010082000000', 'wait 250', '03050704000000000207']);
    assert.equal(r.title(), 'Phase 1: Wetting Capsule (40 ml target)');
    assert.equal(r.sub(), 'At ~40 ml (~12s), lift water tank 1 cm (or let low water run out) to pause chamber!');
    assert.equal(r.soakShown(), true);
    assert.equal(r.el.soakTimerDisplay.textContent, '01:00');

    await r.elapse(5);
    assert.equal(r.title(), 'Phase 1: ~17 / 40 ml pumped');
    await r.elapse(12);
    assert.equal(r.title(), 'Reached ~40 ml! Lift Water Tank Now!');

    r.trace.length = 0;
    await r.status(4, 4, true);
    assert.equal(r.toast(), 'Water pause detected! Starting soak timer.');
    assert.equal(r.title(), 'Soaking / Blooming Capsule (60s)');
    assert.equal(r.sub(), 'Chamber clamped! Refill/seat water tank, then tap Resume when timer reaches 00:00.');
    await r.tick();
    assert.equal(r.el.soakTimerDisplay.textContent, '00:59');
    assert.equal(r.el.soakTimeoutHint.textContent, 'Firmware LONG_BREW_TIMEOUT window remaining: 04:59');
    assert.equal(r.el.brewProgressBar.style.width, '2%');
    for (let i = 0; i < 59; i++) await r.tick();
    assert.equal(r.title(), 'Soak Complete — Tap Resume!');
    assert.equal(r.toast(), 'Soak / Bloom timer complete! Ready for Phase 2.');
    assert.deepEqual(r.writes(), [], 'water-pause never resumes by itself');

    await r.click('btnResumeAfterSoak');
    await r.settle();
    assert.deepEqual(r.writes(), ['011008000001005A000000', '03050704000000000207']);
    assert.equal(r.title(), 'Phase 2: Extracting 90 ml (Max ~90°C)');
    assert.equal(r.soakShown(), false);

    const failed = rig();
    failed.fail = true;
    await failed.h.ctx.startWaterPauseSoakWorkflow(40, 60, 130, 2);
    assert.equal(failed.state.activeWorkflow, null);
    assert.equal(failed.toast(), 'Error: boom');
    assert.equal(failed.soakShown(), false);
  });

  test('Brew [#39]: a dropped or replaced workflow takes its soak countdown with it', async () => {
    // Tank-empty lands between the two writes, then the brew write fails.
    const r = rig();
    const write = r.h.ctx.writeBleCharacteristic;
    let writes = 0;
    r.h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
      if (++writes !== 2) return write(uuid, bytes);
      await r.status(4, 4, true);
      throw new Error('boom');
    };
    await r.h.ctx.startWaterPauseSoakWorkflow(40, 10, 130, 2);
    assert.equal(r.toast(), 'Error: boom');
    assert.equal(r.h.activeIntervals.size, 0, 'the early countdown is cleared');
    assert.equal(r.soakShown(), false);

    // A new start replaces a running countdown.
    const next = rig();
    await next.h.ctx.startWaterPauseSoakWorkflow(40, 10, 130, 2);
    await next.click('btnTriggerSoakTimer');
    await next.h.ctx.startTwoStageBloomMacro(15, 60, 30, 2);
    assert.equal(next.h.activeIntervals.size, 1, 'only the new brew ticker runs');
  });

  test('Brew [#39]: bloom soaks after stage 1 and sends the flush itself at 00:00', async () => {
    const r = rig();
    await r.h.ctx.startTwoStageBloomMacro(15, 10, 30, 2);
    assert.equal(r.title(), 'Stage 1/2: Pulling 15 ml (Max ~90°C)');
    assert.equal(r.sub(), 'After 15 ml finishes, 10s countdown will start automatically.');
    assert.equal(r.soakShown(), true);
    assert.equal(r.el.soakTimerDisplay.textContent, '00:10');
    r.trace.length = 0;
    await r.status(2, 4);
    await r.status(4, 2);
    assert.equal(r.sub(), 'Countdown active! Re-drop cleaning capsule & flick slider if needed; Stage 2 fires at 00:00.');
    for (let i = 0; i < 10; i++) await r.tick();
    assert.deepEqual(r.writes(), ['011008000001001E000000', '03050704000000000207']);
    assert.equal(r.state.activeWorkflow, null);
    assert.equal(r.soakShown(), false);
    assert.equal(r.title(), 'Phase 2: Extracting 30 ml (Max ~90°C)');

    const failed = rig();
    failed.fail = true;
    await failed.h.ctx.startTwoStageBloomMacro(15, 10, 30, 2);
    assert.equal(failed.state.activeWorkflow, null);
    assert.equal(failed.toast(), 'Error: boom');
  });

  test('Brew [#39]: Tank Lifted starts the soak countdown by hand, and disconnect stops it', async () => {
    const r = rig();
    await r.h.ctx.startWaterPauseSoakWorkflow(40, 90, 130, 2);
    await r.click('btnTriggerSoakTimer');
    assert.equal(r.title(), 'Soaking / Blooming Capsule (90s)');
    assert.equal(r.h.activeIntervals.size, 1, 'the brew ticker stops, only the countdown runs');
    r.h.ctx.onDisconnected();
    assert.equal(r.h.activeIntervals.size, 0);
    assert.equal(r.open(), false);
    assert.equal(r.soakShown(), false);
    assert.equal(r.state.activeWorkflow, null);
  });

  test('Brew [#39]: a brew started on the machine gets a sheet that closes on Ready', async () => {
    const r = rig();
    await r.status(2, 4);
    assert.equal(r.title(), 'Extraction in Progress');
    assert.equal(r.sub(), 'Machine is running...');
    assert.equal(r.state.brewDurationSec, 30);
    assert.equal(r.open(), true);
    await r.status(4, 2);
    assert.equal(r.open(), false);
    assert.equal(r.title(), 'Brew Complete');
    assert.equal(r.el.brewProgressBar.style.width, '100%');
    assert.deepEqual(r.writes(), []);
  });

  test('Brew [#39]: Stop sends the abort frame and closes; a failed abort leaves the sheet up', async () => {
    const r = rig();
    await r.h.ctx.startWaterPauseSoakWorkflow(40, 60, 130, 2);
    r.trace.length = 0;
    await r.click('btnStopBrew');
    await r.settle();
    assert.deepEqual(r.writes(), ['03060102']);
    assert.equal(r.open(), false);
    assert.equal(r.soakShown(), false);
    assert.equal(r.state.activeWorkflow, null);
    assert.equal(r.el.badgeScheduleStatus.textContent, 'Idle');
    assert.equal(r.toast(), 'Action cancelled.');

    const failed = rig();
    await failed.h.ctx.brewPreset('Lungo', 2, 0);
    failed.fail = true;
    await failed.click('btnStopBrew');
    await failed.settle();
    assert.equal(failed.open(), true);
  });

  test('Brew [#39]: a rejected command drops the soak and rinse workflows and says why', async () => {
    const reject = (r) => {
      const bytes = new Uint8Array(20);
      bytes[3] = 0x24;
      bytes[4] = 0x03;
      r.h.ctx.handleRawCharacteristicBytes(r.h.eval('BLE_UUIDS.CHAR_CMD_RESPONSE'), bytes);
    };
    const reason = 'Spent capsule container is full! Please empty the bin.';

    const soak = rig();
    await soak.h.ctx.startTwoStageBloomMacro(40, 60, 130, 2);
    await soak.status(2, 4);
    await soak.status(4, 2);
    reject(soak);
    assert.equal(soak.h.activeIntervals.size, 0);
    assert.equal(soak.open(), false);
    assert.equal(soak.soakShown(), false);
    assert.equal(soak.toast(), reason);
    assert.equal(soak.el.ledBannerTitle.textContent, 'Brew Command Rejected by Machine');
    assert.equal(soak.el.ledBannerDesc.textContent, reason);

    const rinse = rig();
    await rinse.h.ctx.startSystemRinseWorkflow();
    reject(rinse);
    assert.equal(rinse.el.badgeRinseStatus.textContent, 'Idle (5 Shots)');
    assert.equal(rinse.el.btnStartSystemRinse.disabled, false);
  });

  test('Brew [#39]: a failed rinse shot halts the rinse with the reason', async () => {
    const r = rig();
    r.fail = true;
    await r.h.ctx.startSystemRinseWorkflow();
    assert.equal(r.state.activeWorkflow, null);
    assert.equal(r.el.badgeRinseStatus.textContent, 'Error');
    assert.equal(r.el.rinseStatusText.textContent, 'System rinse halted at step 1: boom');
    assert.equal(r.toast(), 'System rinse error: boom');
  });

  test('Brew [#39]: while stage 2 waits for the slider, the sheet says to close it', async () => {
    const r = rig();
    await split(r);
    await r.status(2, 4);
    await r.status(4, 2);
    const bytes = new Uint8Array(20);
    bytes[3] = 0x24;
    bytes[4] = 0x12;
    r.h.ctx.handleRawCharacteristicBytes(r.h.eval('BLE_UUIDS.CHAR_CMD_RESPONSE'), bytes);
    assert.equal(r.title(), 'Open & Close Slider for Stage 2');
    assert.equal(r.sub(), 'Hardware requires slider cycle before Stage 2/2: 160ml Water (Warm ~80°C). Open & close slider now...');
    r.h.ctx.handleRawCharacteristicBytes(r.h.eval('BLE_UUIDS.CHAR_SLIDER'), new Uint8Array([0x00]));
    assert.equal(r.sub(), 'Slider open — close slider to launch Stage 2/2: 160ml Water (Warm ~80°C)');
  });

  // A notification the machine would push.
  const notify = (r, name, bytes) => r.h.ctx.handleRawCharacteristicBytes(r.h.eval('BLE_UUIDS')[name], new Uint8Array(bytes));
  const refuse = (r, subCode) => notify(r, 'CHAR_CMD_RESPONSE', [0, 0, 0, 0x24, subCode]);
  const cycleSlider = async (r) => {
    notify(r, 'CHAR_SLIDER', [0x00]);
    notify(r, 'CHAR_SLIDER', [0x02]);
    await r.settle();
  };
  const stop = (r) => r.h.eval('brew.stop()');
  // Split-temp with stage 1 poured, so stage 2 has been sent (or is on its way).
  const pourStage1 = async (r) => {
    await r.status(2, 4);
    r.status(4, 2); // not awaited: a held sleep would never return
    await r.settle();
  };

  test('Fix: Stop while stage 2 waits for the slider closes the sheet and sends nothing more', async () => {
    const r = rig();
    await split(r);
    await pourStage1(r);
    refuse(r, 0x12);
    r.trace.length = 0;
    await stop(r);
    assert.equal(r.open(), false);
    await cycleSlider(r);
    assert.deepEqual(r.writes(), ['03060102']);
  });

  test('Fix: Stop after stage 2 is sent but before Brewing arrives closes the sheet', async () => {
    const r = rig();
    await split(r);
    await pourStage1(r);
    await stop(r);
    assert.equal(r.open(), false);
    assert.equal(r.state.pendingStage2Split, null);
  });

  // Holds the app's next `ms` sleeps until released, so a test can act inside the gap.
  function hold(r, ms) {
    const held = [];
    const run = r.h.ctx.setTimeout;
    r.h.ctx.setTimeout = (fn, t) => (t === ms ? held.push(fn) : run(fn, t));
    return async () => {
      r.h.ctx.setTimeout = run;
      assert.ok(held.length, `something waits ${ms} ms`);
      held.splice(0).forEach((fn) => fn());
      await r.settle();
    };
  }

  const reconnect = (r) => {
    r.h.ctx.onDisconnected();
    r.state.isConnected = true;
  };
  const interruptions = [
    ['Stop', stop], ['a rejection', (r) => refuse(r, 0x03)], ['a disconnect', reconnect]
  ];
  for (const [name, interrupt] of interruptions) {
    test(`Fix: ${name} between recipe and brew write cancels the brew`, async () => {
      for (const start of [
        (ctx) => ctx.brewCustomRecipe(40, 0),
        (ctx) => ctx.brewCustomRecipe(40, 160, { coffeeTemp: 2, waterTemp: 1 }),
        (ctx) => ctx.startWaterPauseSoakWorkflow(40, 60, 130, 2),
        (ctx) => ctx.startTwoStageBloomMacro(40, 60, 130, 2)
      ]) {
        const r = rig();
        const release = hold(r, 250);
        const started = start(r.h.ctx);
        await r.settle();
        await interrupt(r);
        await release();
        await started;
        assert.deepEqual(r.writes().filter((w) => w.startsWith('030507')), []);
        assert.equal(r.open(), false);
        assert.equal(r.soakShown(), false);
      }
    });
  }

  test('Fix: Stop during stage 2, Resume or a rinse gap sends nothing after the abort', async () => {
    const stage2 = async (r) => { await split(r); return () => pourStage1(r); };
    const resume = async (r) => {
      await r.h.ctx.startWaterPauseSoakWorkflow(40, 60, 130, 2);
      return async () => { r.click('btnResumeAfterSoak'); await r.settle(); };
    };
    const rinse = async (r) => {
      await r.h.ctx.startSystemRinseWorkflow();
      return async () => { await r.status(2, 4); r.status(4, 2); await r.settle(); };
    };
    for (const [prepare, ms] of [[stage2, 350], [stage2, 250], [resume, 250], [rinse, 400]]) {
      const r = rig();
      const proceed = await prepare(r);
      const release = hold(r, ms);
      await proceed();
      await stop(r);
      r.trace.length = 0;
      await release();
      assert.deepEqual(r.writes(), [], `${ms} ms gap`);
      assert.equal(r.open(), false);
    }
  });

  test('Fix: a slider-cycle refusal between stage 2 recipe and brew holds the brew back', async () => {
    const r = rig();
    await split(r);
    const release = hold(r, 250);
    await pourStage1(r);
    refuse(r, 0x12);
    r.trace.length = 0;
    await release();
    assert.deepEqual(r.writes(), []);
    assert.equal(r.title(), 'Open & Close Slider for Stage 2');
    await cycleSlider(r);
    assert.deepEqual(r.writes(), ['01100800000200A0000000', '03050704000000000107']);
  });

  test('Fix: Cancel timer while a custom recipe loads schedules nothing', async () => {
    const r = rig();
    r.el.selectScheduleDrink.value = '7';
    r.el.selectScheduleDelay.value = '900';
    const release = hold(r, 250);
    const started = r.h.ctx.scheduleHardwareBrew();
    await r.settle();
    await stop(r);
    r.trace.length = 0;
    await release();
    await started;
    assert.deepEqual(r.writes(), []);
    assert.equal(r.el.badgeScheduleStatus.textContent, 'Idle');
  });

  test('Fix: Save to dial or a slot read during the connect dial walk is refused', async () => {
    const r = rig();
    const { ctx } = r.h;
    const uuids = r.h.eval('BLE_UUIDS');
    r.state.characteristics.set(uuids.CHAR_CUP_TARGET, { properties: {} });
    r.state.characteristics.set(uuids.CHAR_CUP_VOLUME, { properties: {} });
    ctx.readBleCharacteristic = async () => new Uint8Array([0x00, 40, 0xFF, 0xFF]);
    r.el.selectCupTarget.value = '1';
    r.el.inputCupVolume.value = '50';

    const release = hold(r, 120); // the walk waits between reads
    const walk = ctx.readInitialTelemetry();
    await r.settle();
    r.trace.length = 0;
    for (const act of [ctx.writeDialCupSize, ctx.readDialCupSize]) {
      r.el.toast.textContent = '';
      await act();
      assert.match(r.toast(), /^Error: Still reading the machine/);
    }
    assert.deepEqual(r.writes(), []);

    await release();
    await walk;
    r.trace.length = 0;
    await ctx.readDialCupSize();
    assert.equal(r.writes()[0], '0001', 'allowed once the walk is over');
  });

  test('Fix: every new start drops a stage 2 left over from an earlier drink', async () => {
    for (const start of [
      (ctx) => ctx.brewPreset('Espresso', 1, 0),
      (ctx) => ctx.brewCustomRecipe(40, 0),
      (ctx) => ctx.startWaterPauseSoakWorkflow(40, 60, 130, 2),
      (ctx) => ctx.startTwoStageBloomMacro(40, 60, 130, 2),
      (ctx) => ctx.startSystemRinseWorkflow(),
      (ctx) => ctx.scheduleHardwareBrew()
    ]) {
      const r = rig();
      r.el.selectScheduleDrink.value = '1';
      r.el.selectScheduleDelay.value = '900';
      await split(r);
      await pourStage1(r); // stage 2 sent, its Brewing status never arrives
      await start(r.h.ctx);
      assert.equal(r.state.pendingStage2Split, null);
      r.trace.length = 0;
      refuse(r, 0x12); // the new drink's own refusal
      await cycleSlider(r);
      assert.deepEqual(r.writes(), []);
    }
  });

  test('Fix: a double tap starts a preset or a rinse once, and a start after it works again', async () => {
    const r = rig();
    const { ctx } = r.h;
    await Promise.all([ctx.executePresetDrink('espresso', false), ctx.executePresetDrink('espresso', false)]);
    assert.deepEqual(r.writes(), ['03050704000000000001']);
    await ctx.brewPreset('Espresso', 1, 0);
    assert.equal(r.writes().length, 2);

    const rinse = rig();
    await Promise.all([rinse.h.ctx.startSystemRinseWorkflow(), rinse.h.ctx.startSystemRinseWorkflow()]);
    assert.equal(rinse.writes().length, 1);
  });

  test('Fix: a double tap sends a recipe and its brew once, and Stop frees the next start', async () => {
    for (const start of [
      (ctx) => ctx.brewCustomRecipe(40, 0),
      (ctx) => ctx.startWaterPauseSoakWorkflow(40, 60, 130, 2),
      (ctx) => ctx.startTwoStageBloomMacro(40, 60, 130, 2),
      (ctx) => ctx.scheduleHardwareBrew()
    ]) {
      const r = rig();
      r.el.selectScheduleDrink.value = '7';
      r.el.selectScheduleDelay.value = '900';
      const release = hold(r, 250);
      const taps = [start(r.h.ctx), start(r.h.ctx)];
      await r.settle();
      assert.equal(r.writes().length, 1, 'one recipe before the gap');
      await stop(r);
      r.trace.length = 0;
      taps.push(start(r.h.ctx)); // the cancelled start no longer blocks
      await r.settle();
      assert.equal(r.writes().length, 1, 'the start after Stop is sent');
      await release();
      await Promise.all(taps);
      assert.equal(r.writes().filter((w) => w.startsWith('030507')).length, 1);
    }
  });

  test('Fix: a collapsed preset card shows its edits and brews them', async () => {
    const edits = {
      hotwater: [{ waterMl: 100 }, /100 ml/],
      ristretto: [{ coffeeMl: 30 }, /30 ml/],
      espresso: [{ temp: 2 }, /40 ml • Max 90°C/],
      lungo: [{ coffeeMl: 90 }, /90 ml/],
      americano: [{ coffeeMl: 60, waterTemp: 2 }, /60ml Coffee.*ml Water \(Max 90°C\)/],
      'great-americano': [{ coffeeMl: 60 }, /160ml Water.*60ml Coffee/]
    };
    for (const [key, [edit, shown]] of Object.entries(edits)) {
      const brewed = async (expanded) => {
        const r = rig();
        Object.assign(r.state.presetTweaks[key], edit);
        assert.match(r.h.ctx.presetSubtitle(key, r.state.presetTweaks[key]), shown, key);
        await r.h.ctx.executePresetDrink(key, expanded);
        return JSON.stringify([r.writes(), r.state.activeWorkflow?.stage2]); // each rig is its own realm
      };
      assert.deepEqual(await brewed(false), await brewed(true), key);
    }

    // Untouched cards still run the machine's own programmes.
    const r = rig();
    await r.h.ctx.executePresetDrink('americano', false);
    assert.deepEqual(r.writes(), ['03050704000000000005']);
    r.state.presetTweaks.hotwater.waterMl = 100;
    r.h.ctx.resetPresetTweak(r.state, 'hotwater');
    assert.equal(r.h.ctx.presetSubtitle('hotwater', r.state.presetTweaks.hotwater), 'Clean Bypass Spout (Default 250 ml • Max 90°C)');
  });

  test('Fix: a Stop or Cancel timer that cannot be sent says so', async () => {
    const offline = rig();
    offline.state.isConnected = false;
    offline.fail = true;
    await stop(offline);
    assert.equal(offline.toast(), 'Please connect to the machine first!');

    const failed = rig();
    failed.fail = true;
    await stop(failed);
    assert.equal(failed.toast(), 'Stop failed: boom');
  });

  test('Fix: the closing timer of an immediate finish leaves a new brew and its Stop on screen', async () => {
    const r = rig();
    await r.h.ctx.brewPreset('Espresso', 1, 0);
    const held = [];
    r.h.ctx.setTimeout = (fn) => { held.push(fn); return 1; };
    r.h.eval('brew.finish({ immediate: true })');
    await r.h.ctx.brewPreset('Lungo', 2, 0);
    held.forEach((fn) => fn());
    assert.equal(r.open(), true);
  });

  test('Fix: a failed Stop keeps the sheet and its Stop unless the run only waits for the slider', async () => {
    const pouring = rig();
    await split(pouring);
    await pourStage1(pouring);
    pouring.fail = true;
    await stop(pouring);
    assert.equal(pouring.toast(), 'Stop failed: boom');
    assert.equal(pouring.open(), true);

    const waiting = rig();
    await split(waiting);
    await pourStage1(waiting);
    refuse(waiting, 0x12);
    waiting.fail = true;
    await stop(waiting);
    assert.equal(waiting.toast(), 'Stop failed: boom');
    assert.equal(waiting.open(), false);
  });

  test('Fix: a failed Stop just as stage 2 launches closes the sheet, since no brew was sent', async () => {
    const r = rig();
    r.state.machineState = 2;
    await split(r); // stage 1 is 40 ml coffee: 15 s estimate
    const release = hold(r, 350); // the gap before stage 2 is sent
    await pourStage1(r);
    await r.elapse(16); // stage 1 ran past its estimate, so the brew timer finishes inside the gap
    r.fail = true;
    await stop(r);
    assert.equal(r.toast(), 'Stop failed: boom');
    assert.equal(r.open(), false);
    r.fail = false;
    r.trace.length = 0;
    await release();
    assert.deepEqual(r.writes(), []);
  });

  test('Fix: a failed Stop while the stage 2 brew write is on its way keeps the sheet and its Stop', async () => {
    const r = rig();
    await split(r);
    const release = hold(r, 250); // the gap between stage 2's recipe and brew
    await pourStage1(r);
    const write = r.h.ctx.writeBleCharacteristic;
    let landed;
    r.h.ctx.writeBleCharacteristic = async (uuid, bytes) => {
      if (r.h.ctx.bytesToHexNoSpaces(bytes).startsWith('030507')) await new Promise((ok) => { landed = ok; });
      return write(uuid, bytes);
    };
    await release(); // stage 2's brew write goes out and waits
    r.fail = true;
    await stop(r);
    assert.equal(r.toast(), 'Stop failed: boom');
    assert.equal(r.open(), true);
    r.fail = false;
    landed(); // the machine may already be pouring
    await r.settle();
    await stop(r);
    assert.equal(r.open(), false);
  });

  test('Fix: a rinse Stop that cannot be sent does not claim Stopped, and Stop rinse stays usable', async () => {
    for (const press of [(r) => r.h.ctx.stopSystemRinseWorkflow(), stop]) { // the rinse card's Stop, the sheet's
      const r = rig();
      await r.h.ctx.startSystemRinseWorkflow();
      r.fail = true;
      await press(r);
      assert.equal(r.toast(), 'Stop failed: boom');
      assert.equal(r.el.badgeRinseStatus.textContent, 'Stop failed');
      assert.doesNotMatch(r.el.rinseStatusText.textContent, /cancelled/i);
      assert.equal(r.el.btnStopSystemRinse.disabled, false);

      r.fail = false;
      r.trace.length = 0;
      await r.status(2, 4);
      await r.status(4, 2);
      assert.deepEqual(r.writes(), [], 'no further shot');

      await r.h.ctx.stopSystemRinseWorkflow();
      assert.deepEqual(r.writes(), ['03060102']);
      assert.equal(r.el.badgeRinseStatus.textContent, 'Stopped');
      assert.equal(r.el.btnStopSystemRinse.disabled, true);
      assert.equal(r.el.btnStartSystemRinse.disabled, false);
    }
  });

  // The vm harness concatenates core modules into one scope, so it cannot notice a missing import.
  test('Brew [#39]: brew.js and drinks.js import everything they use from other core modules', () => {
    const read = (name) => fs.readFileSync(new URL(`../src/core/${name}`, import.meta.url), 'utf8');
    const files = fs.readdirSync(new URL('../src/core/', import.meta.url));
    for (const file of ['brew.js', 'drinks.js']) {
      const src = read(file);
      const imported = new Set([...src.matchAll(/^import \{([^}]*)\} from/gm)].flatMap((m) => m[1].split(',').map((n) => n.trim())));
      const body = src.replace(/^import [^;]*;/gm, '').replace(/'(?:[^'\\\n]|\\.)*'|\/\/.*$/gm, '');
      for (const other of files.filter((f) => f !== file)) {
        for (const [, name] of read(other).matchAll(/^export (?:async )?(?:const|function) (\w+)/gm)) {
          if (name !== 'state' && new RegExp(`(?<![.\\w])${name}\\b`).test(body)) assert.ok(imported.has(name), `${file} imports ${name}`);
        }
      }
    }
  });

  test('Brew [#39]: the core module runs on its own and reports through its hooks', async () => {
    const { createBrew } = await import('../src/core/brew.js');
    const events = [];
    const state = { isConnected: true, activeWorkflow: null, pendingStage2Split: null, sliderOpen: false, machineState: 2 };
    let fail = false;
    const brew = createBrew({
      state,
      write: async () => { if (fail) throw new Error('boom'); },
      sleep: async () => {},
      log: () => {},
      toast: (text) => events.push(['toast', text]),
      onChange: () => {},
      onRinse: () => events.push(['rinse', brew.rinse.badge, brew.rinse.running]),
      onRejected: (reason) => events.push(['rejected', reason]),
      onStopped: () => events.push(['stopped'])
    });

    assert.equal(brew.view.open, false);
    await brew.startRinse();
    assert.equal(brew.view.open, true);
    assert.equal(brew.view.title, 'System Rinse (1/5)');
    await brew.stopRinse();
    assert.equal(brew.view.soak, false);
    assert.deepEqual(events, [
      ['rinse', 'Step 1 / 5', true], ['stopped'], ['rinse', 'Idle (5 Shots)', false], ['toast', 'Action cancelled.'], ['rinse', 'Stopped', false]
    ]);

    events.length = 0;
    await brew.waterPauseSoak(40, 60, 130, 2);
    assert.equal(brew.view.soakSec, 60);
    brew.startSoakTimer();
    assert.equal(brew.view.phase, 'soaking');
    brew.commandResponse({ hex: '', rejection: 'No.' });
    assert.deepEqual([brew.view.open, brew.view.soak, state.activeWorkflow], [false, false, null]);
    assert.deepEqual(events, [['rejected', 'No.'], ['toast', 'No.']]);
    brew.reset();
    assert.equal(brew.rinse.badge, 'Idle (5 Shots)');
  });

  test('Brew [#39]: a saved bloom recipe runs the water-pause soak at the picked temperature', async () => {
    const r = rig();
    const idx = r.state.savedRecipes.findIndex((recipe) => recipe.id === 'preset-bloom-espresso');
    r.state.recipeTempOverrides['preset-bloom-espresso'] = 1;
    await r.h.ctx.executeSavedRecipe(idx);
    assert.deepEqual(r.writes(), ['011008000001001E000000', '03050704000000000107']);
    assert.equal(r.state.activeWorkflow.type, 'water-pause-soak');
    assert.equal(r.state.activeWorkflow.waitSec, 10);
  });

  test('Last used [new]: a stored choice reads back only with valid volumes, temperatures and stage order', async () => {
    const { sanitizeLastUsed } = await import('../src/core/drinks.js');
    const { PRESET_DRINK_DEFAULTS } = await import('../src/core/protocol.js');
    const kept = sanitizeLastUsed({
      hotwater: { coffeeMl: 0, waterMl: 180, temp: 2 },
      americano: { coffeeMl: 30, waterMl: 150, coffeeTemp: 0, waterTemp: 1, seq: 'water-first' },
      espresso: { coffeeMl: 20, waterMl: 0, temp: 1 }
    });
    assert.deepEqual(Object.keys(kept).sort(), ['americano', 'espresso', 'hotwater']);
    assert.equal(kept.hotwater.waterMl, 180);
    assert.equal(kept.americano.seq, 'water-first');
    // Each bad value drops only its own card.
    const bad = [
      { hotwater: { coffeeMl: 0, waterMl: 999, temp: 2 } },
      { hotwater: { coffeeMl: 0, waterMl: 180, temp: 7 } },
      { americano: { coffeeMl: 30, waterMl: 150, coffeeTemp: 0, waterTemp: 0, seq: 'sideways' } },
      { espresso: { coffeeMl: 40, waterMl: 20, temp: 0 } },
      { lungo: { coffeeMl: 5, waterMl: 0, temp: 0 } },
      { ristretto: { temp: 2 } },
      { espresso: { ...PRESET_DRINK_DEFAULTS.espresso } }
    ];
    for (const raw of bad) assert.deepEqual(sanitizeLastUsed(raw), {}, JSON.stringify(raw));
    for (const raw of [null, 'x', 42, []]) assert.deepEqual(sanitizeLastUsed(raw), {}, String(raw));
    assert.deepEqual(Object.keys(sanitizeLastUsed({ hotwater: { coffeeMl: 0, waterMl: 999, temp: 2 }, espresso: { coffeeMl: 20, waterMl: 0, temp: 1 } })), ['espresso']);
  });

  test('Last used [new]: a card names its last brew, keeps Adjusted for unbrewed edits and shows the default once forgotten', async () => {
    const { presetSubtitle, sanitizeLastUsed } = await import('../src/core/drinks.js');
    const { PRESET_DRINK_DEFAULTS } = await import('../src/core/protocol.js');
    const hot = sanitizeLastUsed({ hotwater: { coffeeMl: 0, waterMl: 180, temp: 2 } }).hotwater;
    assert.equal(presetSubtitle('hotwater', { ...hot }, hot), 'Clean Bypass Spout (Last used 180 ml • Max 90°C)');
    assert.equal(presetSubtitle('hotwater', { ...hot, waterMl: 200 }, hot), 'Adjusted: 200 ml • Max 90°C');
    assert.equal(presetSubtitle('hotwater', { ...PRESET_DRINK_DEFAULTS.hotwater }, null), 'Clean Bypass Spout (Default 250 ml • Max 90°C)');
    const esp = sanitizeLastUsed({ espresso: { coffeeMl: 42, waterMl: 0, temp: 1 } }).espresso;
    assert.equal(presetSubtitle('espresso', { ...esp }, esp), 'Rotary Dial Preset (Last used 42 ml • Warm 80°C)');
    const great = sanitizeLastUsed({ 'great-americano': { coffeeMl: 60, waterMl: 100, temp: 2, coffeeTemp: 2, waterTemp: 1, seq: 'water-first' } })['great-americano'];
    assert.equal(presetSubtitle('great-americano', { ...great }, great), 'Last used 100ml Water (Warm 80°C) → 60ml Coffee (Max 90°C)');
    assert.equal(presetSubtitle('great-americano', { ...great, seq: 'coffee-first' }, great), '60ml Coffee (Max 90°C) → 100ml Water (Warm 80°C)');
  });

  test('Last used [new]: a preset card reports its brew only once the command write went through', async () => {
    const { createBrew } = await import('../src/core/brew.js');
    const { PRESET_DRINK_DEFAULTS } = await import('../src/core/protocol.js');
    const started = [];
    let fail = false;
    const state = {
      isConnected: true, activeWorkflow: null, pendingStage2Split: null, sliderOpen: false, machineState: 2,
      presetTweaks: JSON.parse(JSON.stringify(PRESET_DRINK_DEFAULTS)), machineDialVolumes: { 5: 200 }, expandedPresetDrink: null
    };
    const brew = createBrew({
      state,
      write: async () => { if (fail) throw new Error('boom'); },
      sleep: async () => {}, log: () => {}, toast: () => {},
      onPresetStarted: (key, cfg) => started.push([key, cfg.waterMl])
    });
    await brew.drink('hotwater', false);
    assert.deepEqual(started, [['hotwater', 250]]);
    fail = true;
    await brew.drink('espresso', false);
    state.isConnected = false;
    await brew.drink('espresso', false);
    state.isConnected = true;
    assert.deepEqual(started, [['hotwater', 250]], 'a failed or refused start is not remembered');
    brew.reset();
  });

  test('Last used [new]: a dial size moves a card default but not a remembered choice', async () => {
    const { applyDialVolume } = await import('../src/core/session.js');
    const { PRESET_DRINK_DEFAULTS } = await import('../src/core/protocol.js');
    const before = { espresso: PRESET_DRINK_DEFAULTS.espresso.coffeeMl, lungo: PRESET_DRINK_DEFAULTS.lungo.coffeeMl };
    try {
      const remembered = { ...PRESET_DRINK_DEFAULTS.espresso, coffeeMl: 33, temp: 1 };
      const state = {
        machineDialVolumes: {}, presetTweaks: JSON.parse(JSON.stringify(PRESET_DRINK_DEFAULTS)), presetLastUsed: { espresso: remembered }
      };
      state.presetTweaks.espresso = { ...remembered };
      applyDialVolume(state, 1, 44);
      applyDialVolume(state, 2, 77);
      assert.equal(PRESET_DRINK_DEFAULTS.espresso.coffeeMl, 44, 'the default follows the dial');
      assert.equal(state.presetTweaks.espresso.coffeeMl, 33, 'the remembered choice is kept');
      assert.equal(state.presetTweaks.lungo.coffeeMl, 77, 'a card with nothing remembered follows the dial');
    } finally {
      PRESET_DRINK_DEFAULTS.espresso.coffeeMl = before.espresso;
      PRESET_DRINK_DEFAULTS.lungo.coffeeMl = before.lungo;
    }
  });
}
