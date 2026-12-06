// Scripted stand-in for FlowTag's websocket server, driven per test.
import { WebSocketServer, WebSocket } from "ws";
import { AddressInfo } from "node:net";

export interface MockOptions {
  /** Sent to a client right after it connects (the snapshot push). */
  onConnect?: object[];
  /** Reply builder per incoming action; return the messages to send back. */
  replies?: Record<string, (msg: Record<string, unknown>) => object[]>;
}

export interface MockServer {
  port: number;
  received: Record<string, unknown>[];
  close(): Promise<void>;
}

export async function startMockServer(options: MockOptions): Promise<MockServer> {
  const wss = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => wss.once("listening", resolve));
  const received: Record<string, unknown>[] = [];

  wss.on("connection", (socket: WebSocket) => {
    for (const message of options.onConnect ?? []) {
      socket.send(JSON.stringify(message));
    }
    socket.on("message", (data) => {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>;
      received.push(msg);
      const reply = options.replies?.[String(msg.action)];
      for (const message of reply ? reply(msg) : []) {
        socket.send(JSON.stringify(message));
      }
    });
  });

  return {
    port: (wss.address() as AddressInfo).port,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close(() => resolve());
      }),
  };
}
