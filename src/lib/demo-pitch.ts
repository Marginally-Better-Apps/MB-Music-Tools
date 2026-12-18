/**
 * Development builds only: `mbmusictools:///?demoHz=438.2` makes the tuner
 * hear that pitch, so screenshot flows can show a real reading without a
 * tone generator (`&demoTool=metronome` switches tools). Release builds never read it.
 */
let demoHz = 0;

export function setDemoFrequency(hz: number) {
  demoHz = __DEV__ && Number.isFinite(hz) && hz > 0 ? hz : 0;
}

export function demoFrequency() {
  return demoHz;
}
