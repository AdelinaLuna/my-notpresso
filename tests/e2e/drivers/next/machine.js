import { notPorted } from './not-ported.js';

export const machine = () => notPorted(42, [
  'scheduleBrew',
  'readSchedule',
  'cancelSchedule',
  'expectScheduleBadge',
  'setStock',
  'disableStock',
  'readStock',
  'expectStockCounter',
  'setStockThreshold',
  'expectStockThreshold',
  'setStandbyDelay',
  'setWaterHardness',
  'readUserSettings',
  'expectSettingsSelects',
  'expectLockoutCountdown',
  'expectLockoutAnnounce',
  'expectLockoutAnnounceEmpty',
  'expectLockoutBannerHidden',
]);
