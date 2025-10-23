/**
 * based on https://github.com/yjs/y-websocket/blob/master/src/y-websocket.js
 */

/* eslint-env browser */

import type * as Y from "yjs";
import * as bc from "lib0/broadcastchannel";
import * as time from "lib0/time";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import { Observable } from "lib0/observable";
import * as env from "lib0/environment";
import type { Socket, Channel } from "phoenix";

export const messageSync = 0;
export const messageQueryAwareness = 3;
export const messageAwareness = 1;

const messageHandlers: ((
  encoder: encoding.Encoder,
  decoder: decoding.Decoder,
  PhoenixChannelProvider: PhoenixChannelProvider,
  emitSynced: boolean,
  messageType: number,
) => void)[] = [];

messageHandlers[messageSync] = (
  encoder,
  decoder,
  provider,
  emitSynced,
  _messageType,
) => {
  encoding.writeVarUint(encoder, messageSync);
  const syncMessageType = syncProtocol.readSyncMessage(
    decoder,
    encoder,
    provider.doc,
    provider,
  );
  if (
    emitSynced &&
    syncMessageType === syncProtocol.messageYjsSyncStep2 &&
    !provider.synced
  ) {
    provider.synced = true;
  }
};

messageHandlers[messageQueryAwareness] = (
  encoder,
  _decoder,
  provider,
  _emitSynced,
  _messageType,
) => {
  encoding.writeVarUint(encoder, messageAwareness);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(
      provider.awareness,
      Array.from(provider.awareness.getStates().keys()),
    ),
  );
};

messageHandlers[messageAwareness] = (
  _encoder,
  decoder,
  provider,
  _emitSynced,
  _messageType,
) => {
  awarenessProtocol.applyAwarenessUpdate(
    provider.awareness,
    decoding.readVarUint8Array(decoder),
    provider,
  );
};

const readMessage = (
  provider: PhoenixChannelProvider,
  buf: Uint8Array,
  emitSynced: boolean,
): encoding.Encoder => {
  const decoder = decoding.createDecoder(buf);
  const encoder = encoding.createEncoder();
  const messageType = decoding.readVarUint(decoder);
  const messageHandler = provider.messageHandlers[messageType];
  if (messageHandler) {
    messageHandler(encoder, decoder, provider, emitSynced, messageType);
  } else {
    console.error("Unable to compute message");
  }
  return encoder;
};

const setupChannel = (provider: PhoenixChannelProvider) => {
  if (provider.shouldConnect && provider.channel == null) {
    provider.channel = provider.socket.channel(
      provider.roomname,
      provider.params,
    );

    provider.channel.onError(() => {
      provider.emit("status", [
        {
          status: "disconnected",
        },
      ]);
      provider.synced = false;
      awarenessProtocol.removeAwarenessStates(
        provider.awareness,
        Array.from(provider.awareness.getStates().keys()).filter(
          (client) => client !== provider.doc.clientID,
        ),
        provider,
      );
    });
    provider.channel.onClose(() => {
      provider.emit("status", [
        {
          status: "disconnected",
        },
      ]);
      provider.synced = false;
      awarenessProtocol.removeAwarenessStates(
        provider.awareness,
        Array.from(provider.awareness.getStates().keys()).filter(
          (client) => client !== provider.doc.clientID,
        ),
        provider,
      );
    });

    provider.channel.on("yjs", (data) => {
      provider.wsLastMessageReceived = time.getUnixTime();
      const encoder = readMessage(provider, new Uint8Array(data), true);
      if (encoding.length(encoder) > 1) {
        provider.channel?.push("yjs", encoding.toUint8Array(encoder).buffer);
      }
    });

    provider.emit("status", [
      {
        status: "connecting",
      },
    ]);
    provider.channel.join().receive("ok", (_resp) => {
      provider.emit("status", [
        {
          status: "connected",
        },
      ]);

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, messageSync);
      syncProtocol.writeSyncStep1(encoder, provider.doc);

      const data = encoding.toUint8Array(encoder);
      provider.channel?.push("yjs_sync", data.buffer);

      if (provider.awareness.getLocalState() !== null) {
        const encoderAwarenessState = encoding.createEncoder();
        encoding.writeVarUint(encoderAwarenessState, messageAwareness);
        encoding.writeVarUint8Array(
          encoderAwarenessState,
          awarenessProtocol.encodeAwarenessUpdate(provider.awareness, [
            provider.doc.clientID,
          ]),
        );
        provider.channel?.push(
          "yjs",
          encoding.toUint8Array(encoderAwarenessState).buffer,
        );
      }
    });
  }
};

const broadcastMessage = (
  provider: PhoenixChannelProvider,
  buf: Uint8Array,
) => {
  const channel = provider.channel;
  if (channel?.state === "joined") {
    channel.push("yjs", buf.buffer);
  }
  if (provider.bcconnected) {
    bc.publish(provider.bcChannel, buf, provider);
  }
};

export class PhoenixChannelProvider extends Observable {
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  serverUrl: string;
  channel: Channel | undefined;
  socket: Socket;
  bcChannel: string;
  params: object;
  roomname: string;
  bcconnected: boolean;
  disableBc: boolean;
  wsUnsuccessfulReconnects: number;
  messageHandlers: ((
    encoder: encoding.Encoder,
    decoder: decoding.Decoder,
    PhoenixChannelProvider: PhoenixChannelProvider,
    emitSynced: boolean,
    messageType: number,
  ) => void)[];
  _synced: boolean;
  wsLastMessageReceived: number;
  shouldConnect: boolean;
  _resyncInterval: number;
  _bcSubscriber: (data: any, origin: any) => void;
  _updateHandler: (update: any, origin: any) => void;
  _awarenessUpdateHandler: (
    { added, updated, removed }: { added: any; updated: any; removed: any },
    _origin: any,
  ) => void;
  _exitHandler: () => void;
  _checkInterval: number;

  constructor(
    socket: Socket,
    roomname: string,
    doc: Y.Doc,
    {
      connect = true,
      awareness = new awarenessProtocol.Awareness(doc),
      params = {},
      resyncInterval = -1,
      disableBc = false,
    } = {},
  ) {
    super();
    this.socket = socket;
    this.serverUrl = socket.endPointURL();
    this.bcChannel = this.serverUrl + "/" + roomname;
    this.params = params;
    this.roomname = roomname;
    this.doc = doc;
    this.awareness = awareness;
    this.bcconnected = false;
    this.disableBc = disableBc;
    this.wsUnsuccessfulReconnects = 0;
    this.messageHandlers = messageHandlers.slice();
    this._synced = false;
    this.wsLastMessageReceived = 0;
    this.shouldConnect = connect;

    this._resyncInterval = 0;
    if (resyncInterval > 0) {
      this._resyncInterval = setInterval(() => {
        if (this.channel && this.channel.state == "joined") {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, messageSync);
          syncProtocol.writeSyncStep1(encoder, doc);
          this.channel.push(
            "yjs_sync",
            encoding.toUint8Array(encoder).buffer,
          );
        }
      }, resyncInterval) as any;
    }

    this._bcSubscriber = (data, origin) => {
      if (origin !== this) {
        const encoder = readMessage(this, new Uint8Array(data), false);
        if (encoding.length(encoder) > 1) {
          bc.publish(this.bcChannel, encoding.toUint8Array(encoder), this);
        }
      }
    };

    this._updateHandler = (update, origin) => {
      if (origin !== this) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, messageSync);
        syncProtocol.writeUpdate(encoder, update);
        broadcastMessage(this, encoding.toUint8Array(encoder));
      }
    };
    this.doc.on("update", this._updateHandler);

    this._awarenessUpdateHandler = ({ added, updated, removed }, _origin) => {
      const changedClients = added.concat(updated).concat(removed);
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, messageAwareness);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients),
      );
      broadcastMessage(this, encoding.toUint8Array(encoder));
    };

    this._exitHandler = () => {
      awarenessProtocol.removeAwarenessStates(
        this.awareness,
        [doc.clientID],
        "app closed",
      );
    };

    if (env.isNode && typeof process !== "undefined") {
      process.on("exit", this._exitHandler);
    }
    awareness.on("update", this._awarenessUpdateHandler);
    if (connect) {
      this.connect();
    }
  }

  get synced() {
    return this._synced;
  }

  set synced(state) {
    if (this._synced !== state) {
      this._synced = state;
      this.emit("synced", [state]);
      this.emit("sync", [state]);
    }
  }

  destroy() {
    if (this._resyncInterval !== 0) {
      clearInterval(this._resyncInterval);
    }
    clearInterval(this._checkInterval);
    this.disconnect();
    if (env.isNode && typeof process !== "undefined") {
      process.off("exit", this._exitHandler);
    }
    this.awareness.off("update", this._awarenessUpdateHandler);
    this.doc.off("update", this._updateHandler);
    super.destroy();
  }

  connectBc() {
    if (this.disableBc) {
      return;
    }
    if (!this.bcconnected) {
      bc.subscribe(this.bcChannel, this._bcSubscriber);
      this.bcconnected = true;
    }
    const encoderSync = encoding.createEncoder();
    encoding.writeVarUint(encoderSync, messageSync);
    syncProtocol.writeSyncStep1(encoderSync, this.doc);
    bc.publish(this.bcChannel, encoding.toUint8Array(encoderSync), this);
    const encoderState = encoding.createEncoder();
    encoding.writeVarUint(encoderState, messageSync);
    syncProtocol.writeSyncStep2(encoderState, this.doc);
    bc.publish(this.bcChannel, encoding.toUint8Array(encoderState), this);
    const encoderAwarenessQuery = encoding.createEncoder();
    encoding.writeVarUint(encoderAwarenessQuery, messageQueryAwareness);
    bc.publish(
      this.bcChannel,
      encoding.toUint8Array(encoderAwarenessQuery),
      this,
    );
    const encoderAwarenessState = encoding.createEncoder();
    encoding.writeVarUint(encoderAwarenessState, messageAwareness);
    encoding.writeVarUint8Array(
      encoderAwarenessState,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, [
        this.doc.clientID,
      ]),
    );
    bc.publish(
      this.bcChannel,
      encoding.toUint8Array(encoderAwarenessState),
      this,
    );
  }

  disconnectBc() {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageAwareness);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(
        this.awareness,
        [this.doc.clientID],
        new Map(),
      ),
    );
    broadcastMessage(this, encoding.toUint8Array(encoder));
    if (this.bcconnected) {
      bc.unsubscribe(this.bcChannel, this._bcSubscriber);
      this.bcconnected = false;
    }
  }

  disconnect() {
    this.shouldConnect = false;
    this.disconnectBc();
    if (this.channel != null) {
      this.channel?.leave();
    }
    this.channel = undefined;
  }

  connect() {
    this.shouldConnect = true;
    if (this.channel == null) {
      setupChannel(this);
      this.connectBc();
    }
  }
}
