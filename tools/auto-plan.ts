import { Engine } from "../headless/engine";

type Snapshot = {
  pressure: string;
  usage: { cores: number; availableMB: number; diskFreeMB: number | null };
};

export function choose({ pressure, usage }: Snapshot) {
  const { cores, availableMB, diskFreeMB } = usage;
  const command = { id: "first-run", op: "set_computation_mode" };
  if (pressure !== "normal" || !(cores >= 4 && availableMB >= 4096 &&
      diskFreeMB !== null && diskFreeMB >= 2048)) {
    return { ...command, args: { mode: "Eco" } };
  }
  return { ...command, args: { mode: "Custom", settings: {
    gpu: "cpu", workers: 1, backgroundJobs: 1, adaptive: true,
    memoryMB: Math.min(4096, Math.floor(availableMB / 4)),
    diskMB: Math.min(512, Math.floor(diskFreeMB / 16))
  } } };
}

if (import.meta.main) {
  const engine = new Engine();
  try {
    const status = await engine.run({ id: 1, op: "compute_status" });
    if (!status.ok) throw new Error("Compute status unavailable. Check setup.");
    const command = choose(status.result as Snapshot);
    const plan = await engine.run({ id: 2, op: "compute_plan", args: command.args });
    if (!plan.ok) throw new Error("Profile check failed. Inspect compute_status.");
    console.log(JSON.stringify(command));
  } finally { engine.close(); }
}
