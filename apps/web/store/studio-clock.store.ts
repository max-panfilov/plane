/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { makeAutoObservable, runInAction } from "mobx";
import { clockPath, readTime, TimeError, type Active, type ClockData } from "@/components/studio-time/client";

export class StudioClockStore {
  active: Active | null = null;
  offset = 0;
  ready = false;
  generation = 0;
  user: string | null = null;
  private sequence = 0;
  private channel: BroadcastChannel | null = null;

  constructor() {
    makeAutoObservable<this, "channel" | "sequence">(this, { channel: false, sequence: false }, { autoBind: true });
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
    this.user = null;
    this.ready = false;
    this.active = null;
  }
  async refresh() {
    if (!this.user) return;
    const seq = ++this.sequence;
    try {
      const result = await readTime<ClockData>(clockPath);
      if (seq !== this.sequence) return;
      runInAction(() => {
        if (this.active?.id !== result.active?.id) this.generation++;
        this.active = result.active;
        this.offset = Date.parse(result.server_time) - Date.now();
        this.ready = true;
      });
    } catch (error) {
      if (seq !== this.sequence) return;
      runInAction(() => {
        this.ready = false;
        if (error instanceof TimeError && [401, 403].includes(error.status)) this.active = null;
      });
    }
  }
  update() {
    this.generation++;
    void this.refresh();
  }
  async changed() {
    this.channel?.postMessage("changed");
    this.generation++;
    await this.refresh();
  }
}
