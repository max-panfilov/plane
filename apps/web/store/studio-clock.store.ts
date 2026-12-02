/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { makeAutoObservable, runInAction } from "mobx";
import { readClock, TimeError, type Active } from "@/components/studio-time/client";

export class StudioClockStore {
  active: Active | null = null;
  offset = 0;
  ready = false;
  syncError = false;
  generation = 0;
  user: string | null = null;
  private sequence = 0;
  private pending: Promise<void> | null = null;
  private channel: BroadcastChannel | null = null;

  constructor() {
    makeAutoObservable<this, "channel" | "sequence" | "pending">(
      this,
      { channel: false, sequence: false, pending: false },
      { autoBind: true }
    );
  }
  connect(user: string) {
    this.disconnect();
    this.user = user;
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("studio-time-" + user);
      this.channel.onmessage = this.update;
    }
    void this.refresh();
  }
  disconnect() {
    this.channel?.close();
    this.channel = null;
    this.sequence++;
    this.pending = null;
    this.user = null;
    this.ready = false;
    this.syncError = false;
    this.active = null;
  }
  refresh(force = false): Promise<void> {
    if (!this.user) return Promise.resolve();
    if (this.pending && !force) return this.pending;
    const seq = ++this.sequence;
    const request = this.readClock(seq).finally(() => {
      if (this.sequence === seq) this.pending = null;
    });
    this.pending = request;
    return request;
  }
  private async readClock(seq: number) {
    try {
      const result = await readClock(this.user!);
      if (seq !== this.sequence) return;
      runInAction(() => {
        if (this.active?.id !== result.active?.id) this.generation++;
        this.active = result.active;
        this.offset = Date.parse(result.server_time) - Date.now();
        this.ready = true;
        this.syncError = false;
      });
    } catch (error) {
      if (seq !== this.sequence) return;
      runInAction(() => {
        this.ready = false;
        this.syncError = true;
        if (error instanceof TimeError && [401, 403].includes(error.status)) this.active = null;
      });
    }
  }
  update() {
    this.generation++;
    void this.refresh(true);
  }
  async changed() {
    this.channel?.postMessage("changed");
    this.generation++;
    await this.refresh(true);
  }
}
