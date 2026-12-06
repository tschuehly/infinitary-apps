import { randomUUID } from "node:crypto";

type Mount = { owner: object; panel: string; view: string; card: string };

/** A native view owns its mount until it hides the panel or its connection ends. */
export class PanelThreadMounts {
  private readonly mounts = new Map<string, Mount>();

  open(mount: Mount): string {
    const id = randomUUID();
    this.mounts.set(id, { ...mount });
    return id;
  }

  has(owner: object, id: string, panel: string, view: string): boolean {
    const mount = this.mounts.get(id);
    return mount?.owner === owner && mount.panel === panel && mount.view === view;
  }

  close(owner: object, id: string): boolean {
    if (this.mounts.get(id)?.owner !== owner) return false;
    return this.mounts.delete(id);
  }

  closeOwner(owner: object): void {
    for (const [id, mount] of this.mounts) {
      if (mount.owner === owner) this.mounts.delete(id);
    }
  }
}
