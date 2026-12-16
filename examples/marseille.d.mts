export type StudioOperation={op:string,args:Record<string,unknown>};
export const marseilleManifest:Readonly<Record<'shutterMaterial'|'shutter'|'building'|'addedWindows'|'mast'|'crate'|'camera'|'light'|'sentinel',string>>;
export function marseilleCommands():StudioOperation[];
export function marseilleEdits():StudioOperation[];
