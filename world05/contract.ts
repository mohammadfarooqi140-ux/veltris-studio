/** THE HARBOUR — A LIVING WORLD. Right handed metres; +Z actor forward, +X actor left. */
export const harbour05 = {
  title: 'THE HARBOUR \u2014 A LIVING WORLD',
  actor: { id:'sailor', height:1.75, origin:[0,0,0], yaw:0 },
  dock: { y:0, x:[-1.2,3.2], z:[-6,6], walk:[-5,4] },
  stair: { x:0, z:6, width:2, count:6, rise:.16, run:.32 },
  bench: { x:1.45, z:2.4, seat:.45 },
  sea: { maxX:-1.2, level:-.84 },
  boat: { id:'p05_boat_root', center:[-3.2,-.84,-.9] },
  action: { id:'p05_delivery', camera:'p05_follow', duration:8, actorFrom:[-.45,0,-1.6], actorTo:[.75,0,0] },
  cargo: { id:'p05_cargo', size:[.4,.34,.32], from:[-.45,.79,.48], to:[.75,.79,.48], table:'p05_counter', tableTop:.62 },
  beats: [ [0,'rest'], [.4,'walk'], [2.4,'reach'], [3.4,'lift'], [4.3,'carry'], [6.3,'place'], [7.1,'release'], [8,'look'] ],
} as const;
// Native stages: environmentCommands({dynamicSea:true}); bindSailor(makeSailor());
// harbourMotion(bound) => { commands, clip }; enhanceClip(bound,clip); expressionClip(bound);
// physicsPlan05() => commands; playback then applyPhysics05(snapshot,t,cache?).
