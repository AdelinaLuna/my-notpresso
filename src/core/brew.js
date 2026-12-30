// Brew workflows: preset, custom (single and split-temp), water-pause soak, bloom, 5-shot rinse,
// pause/resume, abort and command rejection. Both UIs drive one instance and render from it.
// Pure: no DOM. Workflow state lives in the store; `view` and `rinse` are what a UI shows.
//
// createBrew(deps)
//   state            the store state
//   write(uuid, bytes), sleep(ms), log(msg, type), toast(text)
//   onChange()       `view` changed
//   onRinse()        `rinse` changed
//   onRejected(why)  the machine refused a command (already toasted, workflows already dropped)
//   onStopped()      the machine accepted an abort, which also cancels a scheduled brew
//   onPresetStarted(drinkKey, cfg)  a preset card's brew went through (its command write)
// view   { open, title, detail, progress 0..100, phase 'brewing'|'soaking'|'done',
//          soak (show the soak controls), soakSec, clampSec (null until first set) }
// rinse  { badge, detail, running }
//
// Start:  preset(name, sizeCode, temp), drink(presetKey, useTweaks), custom(coffeeMl, waterMl, options),
//         saved(recipeIndex), waterPauseSoak(p1Ml, waitSec, p2Ml, temp), bloom(same), startRinse()
// Sheet:  startSoakTimer(), resume(), stop(), stopRinse()
// Feed:   status(prevState, newState, waterTankEmpty), slider(open), commandResponse(parsed),
//         reset() after a disconnect
// Every start refuses with a toast while disconnected, and none of them throws.
// Stop, a rejection, a slider-cycle refusal, a disconnect or a new start cancels what is still on its way:
// nothing more of it is written. guard() captures that for a caller with its own waits.

import { BLE_UUIDS, PRESET_DRINK_DEFAULTS, SYSTEM_RINSE_STEPS, bytesToHex, buildSetRecipePayload, buildProgrammedBrewPayload } from './protocol.js';
import { MACHINE_STATES } from './telemetry.js';
import { getTempLabel, isTwoStagePreset, isPresetEdited, effectiveRecipeTempMode } from './drinks.js';

export function createBrew(deps) {
  const {
    state, write, sleep, log, toast, onChange = () => {}, onRinse = () => {}, onRejected = () => {}, onStopped = () => {},
    onPresetStarted = () => {}
  } = deps;

  const view = { open: false, title: '', detail: '', progress: 0, phase: 'brewing', soak: false, soakSec: null, clampSec: null };
  const rinseIdle = () => ({
    badge: 'Idle (5 Shots)',
    detail: 'Ready to run automated 5-shot purge: Shots 1–3 Lungo (coffee outlet) → Shots 4–5 Hot Water (dedicated water spout).',
    running: false
  });
  const rinse = rinseIdle();

  let epoch = 0; // moves on when whatever is being started must no longer be sent

  // Returns a check that stays true until the epoch moves. Take it before the first await.
  function guard() {
    const mine = epoch;
    return () => epoch === mine;
  }

  function show(patch) {
    Object.assign(view, patch);
    onChange();
  }

  function setRinse(badge, detail, running) {
    Object.assign(rinse, { badge, detail, running: !!running });
    onRinse();
  }

  function resetRinse() {
    Object.assign(rinse, rinseIdle());
    onRinse();
  }

  // Every change of workflow goes through here: a countdown must not outlive the one that started it.
  function setWorkflow(wf) {
    clearInterval(state.soakInterval);
    state.activeWorkflow = wf;
    if (view.soak) show({ soak: false });
  }

  function connected() {
    if (!state.isConnected) toast('Please connect to the machine first!');
    return state.isConnected;
  }

  function calculateBrewDuration(sizeCode) {
    switch (sizeCode) {
      case 0: return 18;
      case 1: return 25;
      case 2: return 40;
      case 5: return 50;
      case 4: return 45;
      default: return 30;
    }
  }

  // Every start the user asks for goes through here. One is sent at a time, so a double tap sends once.
  // It replaces the run before it: nothing more of that run is sent, and its stage 2, soak countdown and
  // rinse status go with it. `refusal` says why a start cannot, leaving that run alone.
  let startingEpoch = -1;
  const asStart = (run, refusal) => async (...args) => {
    if (!connected() || startingEpoch === epoch) return; // a cancelled start no longer blocks
    const why = refusal?.(...args);
    if (why) return void toast(why);
    const mine = startingEpoch = ++epoch;
    state.pendingStage2Split = null;
    if (rinse.running) resetRinse();
    setWorkflow(null);
    try {
      return await run(guard(), ...args);
    } finally {
      if (mine === epoch) startingEpoch = -1;
    }
  };

  // --- Sheet ---

  function track(title, subtitle, durationSec) {
    state.isBrewing = true;
    state.brewDurationSec = durationSec;
    state.brewStartTime = Date.now();
    clearInterval(state.postBrewInterval);
    state.postBrewRemainingSec = 0;

    const keepSoak = state.activeWorkflow && state.activeWorkflow.type !== 'two-stage-split' && state.activeWorkflow.type !== 'system-rinse';
    show({
      open: true,
      phase: 'brewing',
      title,
      detail: subtitle || 'Machine is running. Please keep cup under outlet...',
      progress: 0,
      soak: keepSoak ? view.soak : false
    });

    clearInterval(state.brewInterval);
    state.brewInterval = setInterval(async () => {
      const elapsedSec = (Date.now() - state.brewStartTime) / 1000;
      const patch = { progress: Math.min(100, Math.round((elapsedSec / state.brewDurationSec) * 100)) };

      // If Water-Pause Soak workflow is in Phase 1, show live estimated ml pumped!
      const wf = state.activeWorkflow;
      if (wf && wf.type === 'water-pause-soak' && !wf.soakStarted) {
        const estMl = Math.min(wf.phase2Ml, Math.round(elapsedSec * 3.4));
        patch.title = estMl >= wf.phase1Ml
          ? `Reached ~${wf.phase1Ml} ml! Lift Water Tank Now!`
          : `Phase 1: ~${estMl} / ${wf.phase1Ml} ml pumped`;
      }
      show(patch);

      const isMachineBusy = !!(MACHINE_STATES[state.machineState] && MACHINE_STATES[state.machineState].isBusy);
      const fallbackSec = wf ? state.brewDurationSec + 35 : state.brewDurationSec;
      if (!isMachineBusy && elapsedSec >= fallbackSec) {
        log(`Brew fallback timer fired (workflow=${wf ? wf.type : 'single'}, elapsed=${elapsedSec.toFixed(1)}s, state=${state.machineState})`, 'warn');
        // Fallback if 06aa3a12 notifications did not fire for 2-stage split-temp:
        try {
          if (wf && wf.type === 'two-stage-split' && wf.stage === 1 && !wf.stage2Triggered) {
            await launchStage2(wf, false);
            return;
          }
          if (wf && wf.type === 'two-stage-bloom' && wf.stage === 1 && !wf.soakStarted) {
            beginSoakCountdown(wf.waitSec, 300);
            return;
          }
          if (wf && wf.type === 'system-rinse' && !wf.advancing) {
            await advanceRinse(wf);
            return;
          }
          if (!wf || !wf.soakStarted) {
            finish();
          }
        } catch (err) {
          setWorkflow(null);
          finish({ immediate: true });
          log(`Workflow fallback error: ${err.message}`, 'err');
          toast(`Workflow error: ${err.message}`);
        }
      }
    }, 250);
  }

  function dismiss() {
    clearInterval(state.postBrewInterval);
    state.postBrewRemainingSec = 0;
    show({ open: false });
  }

  function finish({ immediate = false } = {}) {
    state.isBrewing = false;
    clearInterval(state.brewInterval);
    clearInterval(state.postBrewInterval);
    state.postBrewRemainingSec = 0;
    show({ progress: 100 });

    if (immediate || state.activeWorkflow || state.pendingStage2Split || state.errorPresent || state.machineState === 6 || state.machineState === 8) {
      setTimeout(() => {
        if (!state.activeWorkflow && !state.pendingStage2Split && !state.isBrewing && state.postBrewRemainingSec === 0) {
          dismiss();
        }
      }, 600);
      return;
    }

    // EN 350.G (FW 1.244) drops/locks the capsule faster than 10s and rejects post-brew 03 05 07 with 0x24 0x12
    show({ phase: 'done', title: 'Brew Complete' });
    setTimeout(() => {
      if (!state.activeWorkflow && !state.pendingStage2Split && !state.isBrewing) {
        dismiss();
      }
    }, 600);
  }

  // --- Single and split-temp brews ---

  const preset = asStart(async (live, drinkName, sizeCode, tempCode) => {
    state.lastBrewTemp = tempCode & 0xFF;
    const payload = buildProgrammedBrewPayload(sizeCode, tempCode, 0);
    log(`Triggering ${drinkName} (ID: 0x0${sizeCode}, Temp: ${getTempLabel(tempCode)}): ${bytesToHex(payload)}`, 'tx');

    try {
      await write(BLE_UUIDS.CHAR_COMMAND, payload);
      if (!live()) return false;
      track(`Brewing ${drinkName}`, `Temperature: ${getTempLabel(tempCode)}`, calculateBrewDuration(sizeCode));
      return true;
    } catch (err) {
      if (!live()) return false;
      log(`Brew error: ${err.message}`, 'err');
      toast(`Brew error: ${err.message}`);
      return false;
    }
  });

  // Writes the recipe, then brews it. False when it was cancelled on the way, else throws on a failed write.
  async function single(coffeeMl, waterMl, tempCode, sequence, titleLabel, live = guard()) {
    state.lastBrewTemp = tempCode & 0xFF;
    const recipePayload = buildSetRecipePayload(coffeeMl, waterMl, sequence);
    log(`writeRecipe [Coffee ${coffeeMl}ml, Water ${waterMl}ml, ${sequence}]: ${bytesToHex(recipePayload)}`, 'tx');
    try {
      await write(BLE_UUIDS.CHAR_COMMAND, recipePayload);
      await sleep(250);
      if (!live()) return false;

      const execPayload = buildProgrammedBrewPayload(0x07, tempCode, 0);
      log(`writeBrewWithTemperatureNow (0x07, ${getTempLabel(tempCode)}): ${bytesToHex(execPayload)}`, 'tx');
      if (state.pendingStage2Split) state.pendingStage2Split.brewSent = true; // from here a failed Stop may still be pouring
      await write(BLE_UUIDS.CHAR_COMMAND, execPayload);
    } catch (err) {
      if (live()) throw err;
    }
    if (!live()) return false;

    const estDuration = Math.max(15, Math.round((coffeeMl + waterMl) * 0.33));
    track(titleLabel || `Brewing Custom (${coffeeMl}ml + ${waterMl}ml)`, `Temp: ${getTempLabel(tempCode)} • ${sequence === 'water-first' ? 'Water → Coffee' : 'Coffee → Water'}`, estDuration);
    return true;
  }

  /**
   * Executes either a Single-Temp Custom Recipe OR a 2-Stage Split-Temperature Recipe ("Great Americano")!
   */
  const custom = asStart(async (live, coffeeMl, waterMl, options = {}) => {
    const sequence = options.seq || state.customSequence || 'coffee-first';
    const singleTemp = options.temp !== undefined ? options.temp : state.customTemp;
    const coffeeTemp = options.coffeeTemp !== undefined ? options.coffeeTemp : state.customCoffeeTemp;
    const waterTemp = options.waterTemp !== undefined ? options.waterTemp : state.customWaterTemp;
    const splitTemp = options.splitTemp !== undefined ? options.splitTemp : (coffeeTemp !== waterTemp);

    // If only 1 ingredient is > 0 or both temperatures are identical, run native 1-command recipe:
    if (!splitTemp || coffeeMl === 0 || waterMl === 0 || coffeeTemp === waterTemp) {
      const effectiveTemp = coffeeMl === 0
        ? waterTemp
        : (options.splitTemp === false && options.temp !== undefined ? singleTemp : coffeeTemp);
      try {
        return await single(coffeeMl, waterMl, effectiveTemp, sequence);
      } catch (err) {
        log(`Custom recipe error: ${err.message}`, 'err');
        toast(`Error: ${err.message}`);
        return false;
      }
    }

    // Otherwise execute 2-Stage Split-Temperature Orchestration!
    const firstIsWater = sequence === 'water-first';
    const stage1 = firstIsWater
      ? { coffeeMl: 0, waterMl, temp: waterTemp, label: `Stage 1/2: ${waterMl}ml Water (${getTempLabel(waterTemp)})` }
      : { coffeeMl, waterMl: 0, temp: coffeeTemp, label: `Stage 1/2: ${coffeeMl}ml Coffee (${getTempLabel(coffeeTemp)})` };
    const stage2 = firstIsWater
      ? { coffeeMl, waterMl: 0, temp: coffeeTemp, label: `Stage 2/2: ${coffeeMl}ml Coffee (${getTempLabel(coffeeTemp)})` }
      : { coffeeMl: 0, waterMl, temp: waterTemp, label: `Stage 2/2: ${waterMl}ml Water (${getTempLabel(waterTemp)})` };

    setWorkflow({
      type: 'two-stage-split',
      stage: 1,
      stage1,
      stage2,
      stage2Triggered: false
    });

    log(`Starting 2-Stage Split-Temp Brew: [${stage1.label}] -> [${stage2.label}]`, 'info');
    try {
      if (!await single(stage1.coffeeMl, stage1.waterMl, stage1.temp, 'coffee-first', stage1.label)) return false;
      show({ detail: `Next up automatically: ${stage2.label}` });
      return true;
    } catch (err) {
      if (live()) setWorkflow(null);
      log(`Split-temp Stage 1 error: ${err.message}`, 'err');
      toast(`Error: ${err.message}`);
      return false;
    }
  }, (coffeeMl, waterMl) => coffeeMl === 0 && waterMl === 0 && 'Set at least Coffee or Water volume above 0 ml!');

  async function launchStage2(wf, withSettleDelay = false) {
    wf.stage = 2;
    wf.stage2Triggered = true;
    wf.brewSent = false;
    const s2 = wf.stage2;
    setWorkflow(null);
    state.pendingStage2Split = wf;
    const live = guard();
    try {
      log(`Launching Stage 2 (${withSettleDelay ? 'READY transition' : 'fallback timer'}): ${s2.label}`, 'info');
      if (withSettleDelay) {
        await sleep(350);
        if (!live()) return;
      }
      await single(s2.coffeeMl, s2.waterMl, s2.temp, 'coffee-first', s2.label, live);
    } catch (err) {
      if (live()) {
        state.pendingStage2Split = null;
        finish({ immediate: true });
      }
      log(`Split-temp Stage 2 error: ${err.message}`, 'err');
      toast(`Stage 2 error: ${err.message}`);
    }
  }

  // --- Presets and saved recipes ---

  // Resolves true when the brew's command write went through. Only then is the choice reported as used.
  function drink(drinkKey, expanded = false) {
    const def = PRESET_DRINK_DEFAULTS[drinkKey];
    if (!def) return;
    const tweak = state.presetTweaks[drinkKey];
    // A collapsed card still shows its edits, so they are what it brews.
    const useTweaks = expanded || (!!tweak && isPresetEdited(drinkKey, tweak));
    const cfg = useTweaks ? (tweak || def) : def;
    const reported = (start) => start.then((ok) => {
      if (ok) onPresetStarted(drinkKey, cfg);
      return ok;
    });

    if (isTwoStagePreset(def)) {
      const seq = cfg.seq || def.seq || 'coffee-first';
      const coffeeTemp = cfg.coffeeTemp !== undefined ? cfg.coffeeTemp : (cfg.temp !== undefined ? cfg.temp : 0);
      const waterTemp = cfg.waterTemp !== undefined ? cfg.waterTemp : (cfg.temp !== undefined ? cfg.temp : 0);
      state.selectedTemp = coffeeTemp;
      if (!useTweaks && def.sizeCode !== null) {
        return reported(preset(def.name, def.sizeCode, coffeeTemp));
      }
      return reported(custom(cfg.coffeeMl, cfg.waterMl, {
        seq,
        splitTemp: coffeeTemp !== waterTemp,
        temp: coffeeTemp,
        coffeeTemp,
        waterTemp
      }));
    }

    if (cfg.temp === 0 || cfg.temp === 1 || cfg.temp === 2) {
      state.selectedTemp = cfg.temp;
    }
    const dialVol = drinkKey === 'hotwater' ? ((state.machineDialVolumes && state.machineDialVolumes[5]) || 200) : def.coffeeMl;
    const volChanged = drinkKey === 'hotwater'
      ? (cfg.waterMl !== dialVol)
      : (useTweaks && (cfg.coffeeMl !== def.coffeeMl || cfg.waterMl !== def.waterMl));
    if (!volChanged) {
      return reported(preset(def.name, def.sizeCode, cfg.temp));
    }
    return reported(custom(cfg.coffeeMl, cfg.waterMl, {
      seq: 'coffee-first',
      splitTemp: false,
      temp: cfg.temp,
      coffeeTemp: cfg.temp,
      waterTemp: cfg.temp
    }));
  }

  function saved(idx) {
    const r = state.savedRecipes[idx];
    if (!r) return;
    const mode = effectiveRecipeTempMode(state, r, idx);
    if (r.kind === 'bloom') {
      const tempCode = (mode === 0 || mode === 1 || mode === 2) ? mode : (r.temp !== undefined ? r.temp : 0);
      return waterPauseSoak(r.phase1Ml, r.waitSec, r.phase2Ml, tempCode);
    }
    if (mode === 0 || mode === 1 || mode === 2) {
      return custom(r.coffeeMl, r.waterMl, {
        ...r,
        splitTemp: false,
        temp: mode,
        coffeeTemp: mode,
        waterTemp: mode
      });
    }
    return custom(r.coffeeMl, r.waterMl, r);
  }

  // --- Bloom and cleaning capsule soaks ---

  const waterPauseSoak = asStart(async (live, phase1Ml, waitSec, phase2Ml, tempCode) => {
    const phase1Sec = Math.max(5, Math.round(phase1Ml / 3.4));
    setWorkflow({
      type: 'water-pause-soak',
      phase1Ml,
      phase1Sec,
      waitSec,
      phase2Ml,
      tempCode,
      soakStarted: false
    });

    log(`Starting In-Chamber Water-Pause Soak: Phase 1 (~${phase1Ml}ml / ~${phase1Sec}s) -> ${waitSec}s Soak -> ${phase2Ml}ml Flush`, 'info');
    try {
      if (!await single(phase2Ml, 0, tempCode, 'coffee-first', `Phase 1: Wetting Capsule (${phase1Ml} ml target)`)) return;
      show({
        soak: true,
        soakSec: waitSec,
        detail: `At ~${phase1Ml} ml (~${phase1Sec}s), lift water tank 1 cm (or let low water run out) to pause chamber!`
      });
    } catch (err) {
      if (live()) setWorkflow(null);
      log(`Water-pause start error: ${err.message}`, 'err');
      toast(`Error: ${err.message}`);
    }
  });

  const bloom = asStart(async (live, phase1Ml, waitSec, phase2Ml, tempCode) => {
    setWorkflow({
      type: 'two-stage-bloom',
      stage: 1,
      phase1Ml,
      waitSec,
      phase2Ml,
      tempCode,
      soakStarted: false,
      stage2Triggered: false
    });

    log(`Starting 2-Stage Bloom/Clean Macro: ${phase1Ml}ml -> ${waitSec}s Wait -> ${phase2Ml}ml`, 'info');
    try {
      if (!await single(phase1Ml, 0, tempCode, 'coffee-first', `Stage 1/2: Pulling ${phase1Ml} ml (${getTempLabel(tempCode)})`)) return;
      show({
        soak: true,
        soakSec: waitSec,
        detail: `After ${phase1Ml} ml finishes, ${waitSec}s countdown will start automatically.`
      });
    } catch (err) {
      if (live()) setWorkflow(null);
      log(`2-Stage macro error: ${err.message}`, 'err');
      toast(`Error: ${err.message}`);
    }
  });

  function beginSoakCountdown(waitSec, clampMaxSec = 300) {
    if (!state.activeWorkflow) return;
    state.activeWorkflow.soakStarted = true;
    state.soakRemainingSec = waitSec;
    state.clampTimeoutRemainingSec = clampMaxSec;

    clearInterval(state.brewInterval);
    clearInterval(state.soakInterval);
    log(`Soak timer active (${waitSec}s, clamp window ${clampMaxSec}s)`, 'info');

    show({
      soak: true,
      phase: 'soaking',
      title: `Soaking / Blooming Capsule (${waitSec}s)`,
      detail: state.activeWorkflow.type === 'water-pause-soak'
        ? 'Chamber clamped! Refill/seat water tank, then tap Resume when timer reaches 00:00.'
        : 'Countdown active! Re-drop cleaning capsule & flick slider if needed; Stage 2 fires at 00:00.'
    });

    state.soakInterval = setInterval(async () => {
      state.soakRemainingSec = Math.max(0, state.soakRemainingSec - 1);
      state.clampTimeoutRemainingSec = Math.max(0, state.clampTimeoutRemainingSec - 1);

      show({
        soakSec: state.soakRemainingSec,
        clampSec: state.clampTimeoutRemainingSec,
        progress: Math.min(100, Math.round(((waitSec - state.soakRemainingSec) / Math.max(1, waitSec)) * 100))
      });

      if (state.soakRemainingSec === 0) {
        clearInterval(state.soakInterval);
        toast('Soak / Bloom timer complete! Ready for Phase 2.');
        log('Soak / Bloom timer reached 00:00!', 'info');

        if (state.activeWorkflow && state.activeWorkflow.type === 'two-stage-bloom' && !state.activeWorkflow.stage2Triggered) {
          await resume();
        } else {
          show({ title: 'Soak Complete — Tap Resume!' });
        }
      }
    }, 1000);
  }

  // "Tank lifted": start the countdown without waiting for the tank-empty notification.
  function startSoakTimer() {
    beginSoakCountdown(state.activeWorkflow ? state.activeWorkflow.waitSec : state.bloomWaitSec, 300);
  }

  async function resume() {
    const wf = state.activeWorkflow;
    if (!wf) return;
    clearInterval(state.soakInterval);
    wf.stage2Triggered = true;
    show({ soak: false, phase: 'brewing' });

    const flushMl = wf.type === 'water-pause-soak'
      ? Math.max(15, wf.phase2Ml - wf.phase1Ml)
      : wf.phase2Ml;

    try {
      log(`Triggering Phase 2 Extraction (${flushMl} ml @ ${getTempLabel(wf.tempCode)})...`, 'tx');
      setWorkflow(null);
      await single(flushMl, 0, wf.tempCode, 'coffee-first', `Phase 2: Extracting ${flushMl} ml (${getTempLabel(wf.tempCode)})`);
    } catch (err) {
      log(`Phase 2 resume error: ${err.message}`, 'err');
      toast(`Resume error: ${err.message}`);
    }
  }

  // --- 5-shot system rinse ---

  const startRinse = asStart(async (live) => {
    setWorkflow({
      type: 'system-rinse',
      stepIndex: 0,
      totalSteps: SYSTEM_RINSE_STEPS.length,
      advancing: false
    });
    log('Starting First-Use / Post-Weekend 5-Shot System Rinse (3x Lungo + 2x Hot Water)...', 'info');
    await runRinseStep(live);
  }, () => state.sliderOpen && 'Close the capsule slider (with no capsule inside) before rinsing!');

  async function runRinseStep(live = guard()) {
    const wf = state.activeWorkflow;
    if (!wf || wf.type !== 'system-rinse') return;
    const s = SYSTEM_RINSE_STEPS[wf.stepIndex];
    if (!s) return;
    wf.advancing = false;
    wf.sawBrewing = false;
    setRinse(`Step ${s.step} / ${wf.totalSteps}`, `Running ${s.label}...`, true);
    const payload = buildProgrammedBrewPayload(s.sizeCode, s.tempCode, 0);
    log(`System Rinse [${s.step}/${wf.totalSteps}] ${s.label}: ${bytesToHex(payload)}`, 'tx');
    try {
      await write(BLE_UUIDS.CHAR_COMMAND, payload);
      if (!live()) return;
      track(`System Rinse (${s.step}/${wf.totalSteps})`, s.label, calculateBrewDuration(s.sizeCode));
    } catch (err) {
      if (!live()) return;
      log(`System rinse error at step ${s.step}: ${err.message}`, 'err');
      setWorkflow(null);
      setRinse('Error', `System rinse halted at step ${s.step}: ${err.message}`, false);
      toast(`System rinse error: ${err.message}`);
    }
  }

  async function advanceRinse(wf) {
    if (!wf || wf.type !== 'system-rinse' || wf.advancing) return;
    if (wf.stepIndex + 1 < SYSTEM_RINSE_STEPS.length) {
      wf.advancing = true;
      wf.stepIndex += 1;
      log(`System Rinse step complete. Advancing to shot ${wf.stepIndex + 1}/${wf.totalSteps}...`, 'info');
      const live = guard();
      await sleep(400);
      if (live()) await runRinseStep();
      return;
    }
    setWorkflow(null);
    finish({ immediate: true });
    setRinse('Complete ✓', '5-shot System Rinse complete (3x Lungo + 2x Hot Water)! Empty drip tray & capsule bin.', false);
    log('5-Shot System Rinse finished (3x Lungo + 2x Hot Water).', 'info');
    toast('5-Shot System Rinse complete! Empty drip tray.');
  }

  async function stopRinse() {
    if (await stop()) setRinse('Stopped', 'System rinse cancelled by user.', false);
  }

  // --- Abort, telemetry and disconnect ---

  // True once the machine took the abort.
  async function stop() {
    if (!connected()) return false;
    epoch += 1;
    const stoppingRinse = rinse.running; // stays true after a failed Stop, until one gets through
    setWorkflow(null);
    const pending = state.pendingStage2Split;
    // Nothing pours while stage 2 waits for the slider or has not sent its brew yet.
    const nothingPouring = !!pending && (!!pending.awaitingSliderCycle || !pending.brewSent);
    state.pendingStage2Split = null;

    const stopPayload = new Uint8Array([0x03, 0x06, 0x01, 0x02]);
    log(`Sending Abort Action (03 06 01 02): ${bytesToHex(stopPayload)}`, 'tx');
    try {
      await write(BLE_UUIDS.CHAR_COMMAND, stopPayload);
      finish({ immediate: true });
      onStopped();
      if (stoppingRinse) resetRinse();
      toast('Action cancelled.');
      return true;
    } catch (err) {
      log(`Cancel error: ${err.message}`, 'err');
      toast(state.isConnected ? `Stop failed: ${err.message}` : 'Please connect to the machine first!');
      if (nothingPouring) finish({ immediate: true }); // otherwise keep Stop on screen
      // `running` keeps Stop rinse enabled. A disconnect has already reset the card.
      if (stoppingRinse && rinse.running) {
        setRinse('Stop failed', 'Stop did not reach the machine. The current shot may still be pouring; no further shots will be sent. Tap Stop rinse again.', true);
      }
      return false;
    }
  }

  async function followStatus(prevState, newState, waterTankEmpty) {
    const wf = state.activeWorkflow;
    if (wf && newState === 4) {
      wf.sawBrewing = true;
    }
    if (newState === 4 && state.pendingStage2Split && !state.pendingStage2Split.awaitingSliderCycle) {
      state.pendingStage2Split = null;
    }
    const finishedBrewing = (prevState === 4 || !!(wf && wf.sawBrewing)) && newState === 2;

    // 1. If In-Chamber Water-Pause Soak detects Water Tank Empty (06aa3a12 bit 7), auto-start the soak countdown!
    if (wf && wf.type === 'water-pause-soak' && !wf.soakStarted && waterTankEmpty) {
      log('Detected Water Tank Empty (06aa3a12 bit 7) — chamber is paused & clamped! Starting soak countdown.', 'info');
      toast('Water pause detected! Starting soak timer.');
      beginSoakCountdown(wf.waitSec, 300);
      return;
    }

    // 2. If 2-Stage Split-Temp finished Stage 1 (transitioned from BREWING back to READY=2):
    if (wf && wf.type === 'two-stage-split' && wf.stage === 1 && !wf.stage2Triggered) {
      if (finishedBrewing) {
        await launchStage2(wf, true);
        return;
      }
    }

    // 3. If 2-Stage Bloom/Clean Macro finished Stage 1 (transitioned from BREWING back to READY=2):
    if (wf && wf.type === 'two-stage-bloom' && wf.stage === 1 && !wf.soakStarted) {
      if (finishedBrewing) {
        log(`Phase 1 complete. Starting ${wf.waitSec}s soak/bloom countdown...`, 'info');
        beginSoakCountdown(wf.waitSec, 300);
        return;
      }
    }

    // 4. If 5-Shot System Rinse finished current step (transitioned from BREWING back to READY=2):
    if (wf && wf.type === 'system-rinse' && !wf.advancing) {
      if (finishedBrewing) {
        await advanceRinse(wf);
        return;
      }
    }

    // Standard brew progress tracking
    const mState = MACHINE_STATES[newState] || { isBusy: false };
    if (mState.isBusy && !state.isBrewing) {
      track('Extraction in Progress', 'Machine is running...', 30);
    } else if (!mState.isBusy && state.isBrewing && !state.activeWorkflow) {
      finish();
    }
  }

  async function status(prevState, newState, waterTankEmpty) {
    try {
      await followStatus(prevState, newState, waterTankEmpty);
    } catch (err) {
      setWorkflow(null);
      finish({ immediate: true });
      log(`Workflow update error: ${err.message}`, 'err');
      toast(`Workflow error: ${err.message}`);
    }
  }

  function slider(isOpen) {
    const pending = state.pendingStage2Split;
    if (!pending || !pending.awaitingSliderCycle) return;
    if (isOpen) {
      pending.sawSliderOpen = true;
      show({ detail: `Slider open — close slider to launch ${pending.stage2.label}` });
    } else if (pending.sawSliderOpen) {
      pending.awaitingSliderCycle = false;
      log(`Slider cycled (OPEN -> CLOSED); auto-launching Stage 2: ${pending.stage2.label}`, 'info');
      launchStage2(pending, true);
    }
  }

  function reject(reason, hex) {
    epoch += 1;
    log(`[06aa3a52 Command Rejected] ${reason} (${hex})`, 'err');
    const wasRinse = !!(state.activeWorkflow && state.activeWorkflow.type === 'system-rinse');
    setWorkflow(null);
    state.pendingStage2Split = null;
    finish({ immediate: true });
    show({ open: false });
    if (wasRinse) resetRinse();
    onRejected(reason);
    toast(reason);
  }

  // `parsed` is parseCommandResponse(bytes).
  function commandResponse({ hex, respCode, subCode, rejection, ack, needsSliderCycle }) {
    if (needsSliderCycle && state.pendingStage2Split && !state.pendingStage2Split.awaitingSliderCycle) {
      epoch += 1;
      const pending = state.pendingStage2Split;
      pending.awaitingSliderCycle = true;
      pending.sawSliderOpen = false;
      clearInterval(state.brewInterval);
      state.isBrewing = false;
      show({
        title: 'Open & Close Slider for Stage 2',
        detail: `Hardware requires slider cycle before ${pending.stage2.label}. Open & close slider now...`
      });
      log(`[06aa3a52] Stage 2 paused (0x24 0x12): waiting for slider OPEN -> CLOSED before ${pending.stage2.label} (${hex})`, 'warn');
      toast('Open & close slider to start Stage 2!');
    } else if (rejection) {
      reject(rejection, hex);
    } else if (ack) {
      log(`[06aa3a52 CommandResponse] ACK / DONE (${hex})`, 'rx');
    } else {
      log(`[06aa3a52 CommandResponse] code=0x${respCode.toString(16)} sub=0x${subCode.toString(16)} (${hex})`, 'rx');
    }
  }

  // After a disconnect. The caller has already cleared the store (resetConnectionState).
  function reset() {
    epoch += 1;
    clearInterval(state.brewInterval);
    clearInterval(state.soakInterval);
    dismiss();
    show({ soak: false });
    resetRinse();
  }

  return {
    view, rinse,
    preset, drink, custom, saved, waterPauseSoak, bloom, startRinse,
    startSoakTimer, resume, stop, stopRinse,
    status, slider, commandResponse, reset,
    // For a start written elsewhere (the scheduled brew): run(live) under the same rules as the ones here.
    start: (run) => asStart(run)(),
    // Used by the Classic UI and its tests.
    single, track, finish, dismiss, launchStage2
  };
}
