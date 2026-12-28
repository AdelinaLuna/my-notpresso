// What the app bar says about the connection and the machine. Pure: reads the store only.
import { machineStatusLabel, statusWarnings } from '../core/telemetry.js';

export function describeStatus(state) {
  if (state.isScanning) return { connection: 'scanning', health: 'idle', summary: 'Select your Expert EN 350.G' };
  if (!state.isConnected) return { connection: 'disconnected', health: 'idle', summary: 'EN 350.G not connected' };

  const stock = state.capsuleStock;
  const threshold = state.capsuleStockThreshold;
  const stockLow = stock !== null && (stock === 0 || state.capsuleStockLow || (threshold !== null && stock <= threshold));
  const extra = [state.sliderOpen && 'Slider Open', stockLow && 'Stock Low'].filter(Boolean);
  // machineStatusLabel already lists statusWarnings(); append ours inside the same brackets.
  let summary = machineStatusLabel(state);
  if (extra.length) summary = statusWarnings(state).length ? `${summary.slice(0, -1)}, ${extra.join(', ')})` : `${summary} (${extra.join(', ')})`;

  const fault = state.waterTankEmpty || state.capsuleContainerFull || state.errorPresent || state.obstacleDetected
    || state.machineState === 8 || state.machineState === 10;
  const health = fault ? 'error' : (state.descalingNeeded || extra.length ? 'warning' : 'ok');
  return { connection: 'connected', health, summary };
}
