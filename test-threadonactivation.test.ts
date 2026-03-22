/**
 * Tests for threadOnActivation feature.
 *
 * Uses minimal vitest config (vitest.minimal.config.ts) to avoid the heavy
 * test/setup.ts imports that exhaust memory on constrained hardware.
 */
import { describe, expect, it } from "vitest";
import { resolveThreadSessionKeys } from "./src/routing/session-key.js";

// ---- resolveThreadSessionKeys unit tests ----

describe("resolveThreadSessionKeys", () => {
  const base = "agent:main:slack:channel:c123";

  it("returns base key when no threadId (channel session)", () => {
    const result = resolveThreadSessionKeys({
      baseSessionKey: base,
      threadId: undefined,
    });
    expect(result.sessionKey).toBe(base);
    expect(result.parentSessionKey).toBeUndefined();
  });

  it("appends :thread:<ts> when threadId provided", () => {
    const result = resolveThreadSessionKeys({
      baseSessionKey: base,
      threadId: "1770408518.451689",
    });
    expect(result.sessionKey).toBe(`${base}:thread:1770408518.451689`);
  });

  it("sets parentSessionKey when provided with threadId", () => {
    const result = resolveThreadSessionKeys({
      baseSessionKey: base,
      threadId: "1770408518.451689",
      parentSessionKey: base,
    });
    expect(result.sessionKey).toBe(`${base}:thread:1770408518.451689`);
    expect(result.parentSessionKey).toBe(base);
  });

  it("ignores parentSessionKey when no threadId", () => {
    const result = resolveThreadSessionKeys({
      baseSessionKey: base,
      threadId: undefined,
      parentSessionKey: base,
    });
    expect(result.sessionKey).toBe(base);
    // parentSessionKey is only relevant when threadId is present
    expect(result.parentSessionKey).toBeUndefined();
  });
});

// ---- threadOnActivation routing logic tests ----
// These test the core routing decision extracted from prepare.ts

type ThreadContext = {
  incomingThreadTs?: string;
  messageTs?: string;
  isThreadReply: boolean;
};

/**
 * Reimplements the roomThreadId resolution from prepare.ts to test the
 * threadOnActivation logic in isolation.
 */
function resolveRoomThreadId(params: {
  threadOnActivation: boolean;
  threadContext: ThreadContext;
  threadTs: string | undefined;
  isThreadReply: boolean;
}): string | undefined {
  const { threadOnActivation, threadContext, threadTs, isThreadReply } = params;
  return isThreadReply && threadTs
    ? threadTs
    : threadOnActivation && !isThreadReply && threadContext.messageTs
      ? threadContext.messageTs
      : undefined;
}

describe("threadOnActivation routing", () => {
  describe("threadOnActivation: false (default behavior)", () => {
    it("top-level channel message gets no thread ID (stays on channel session)", () => {
      const result = resolveRoomThreadId({
        threadOnActivation: false,
        threadContext: {
          messageTs: "1770408518.451689",
          isThreadReply: false,
        },
        threadTs: undefined,
        isThreadReply: false,
      });
      expect(result).toBeUndefined();
    });

    it("thread reply gets thread_ts as thread ID", () => {
      const result = resolveRoomThreadId({
        threadOnActivation: false,
        threadContext: {
          incomingThreadTs: "1770408518.000000",
          messageTs: "1770408520.123456",
          isThreadReply: true,
        },
        threadTs: "1770408518.000000",
        isThreadReply: true,
      });
      expect(result).toBe("1770408518.000000");
    });
  });

  describe("threadOnActivation: true", () => {
    it("top-level channel message gets own thread ID from messageTs", () => {
      const result = resolveRoomThreadId({
        threadOnActivation: true,
        threadContext: {
          messageTs: "1770408518.451689",
          isThreadReply: false,
        },
        threadTs: undefined,
        isThreadReply: false,
      });
      expect(result).toBe("1770408518.451689");
    });

    it("thread reply still uses thread_ts (not affected)", () => {
      const result = resolveRoomThreadId({
        threadOnActivation: true,
        threadContext: {
          incomingThreadTs: "1770408518.000000",
          messageTs: "1770408520.123456",
          isThreadReply: true,
        },
        threadTs: "1770408518.000000",
        isThreadReply: true,
      });
      expect(result).toBe("1770408518.000000");
    });

    it("produces isolated session keys for parallel activations", () => {
      const base = "agent:main:slack:channel:c123";
      const msg1Ts = "1770408518.451689";
      const msg2Ts = "1770408519.789012";

      const threadId1 = resolveRoomThreadId({
        threadOnActivation: true,
        threadContext: { messageTs: msg1Ts, isThreadReply: false },
        threadTs: undefined,
        isThreadReply: false,
      });
      const threadId2 = resolveRoomThreadId({
        threadOnActivation: true,
        threadContext: { messageTs: msg2Ts, isThreadReply: false },
        threadTs: undefined,
        isThreadReply: false,
      });

      const session1 = resolveThreadSessionKeys({
        baseSessionKey: base,
        threadId: threadId1,
      });
      const session2 = resolveThreadSessionKeys({
        baseSessionKey: base,
        threadId: threadId2,
      });

      expect(session1.sessionKey).toBe(`${base}:thread:${msg1Ts}`);
      expect(session2.sessionKey).toBe(`${base}:thread:${msg2Ts}`);
      expect(session1.sessionKey).not.toBe(session2.sessionKey);
    });

    it("follow-up in thread routes to same session as initial activation", () => {
      const base = "agent:main:slack:channel:c123";
      const originalTs = "1770408518.451689";

      // Initial activation (top-level message)
      const activationThreadId = resolveRoomThreadId({
        threadOnActivation: true,
        threadContext: { messageTs: originalTs, isThreadReply: false },
        threadTs: undefined,
        isThreadReply: false,
      });

      // Follow-up in thread (user replies in the thread)
      const followUpThreadId = resolveRoomThreadId({
        threadOnActivation: true,
        threadContext: {
          incomingThreadTs: originalTs,
          messageTs: "1770408520.123456",
          isThreadReply: true,
        },
        threadTs: originalTs,
        isThreadReply: true,
      });

      const activationSession = resolveThreadSessionKeys({
        baseSessionKey: base,
        threadId: activationThreadId,
      });
      const followUpSession = resolveThreadSessionKeys({
        baseSessionKey: base,
        threadId: followUpThreadId,
      });

      // Both should resolve to the same session
      expect(activationSession.sessionKey).toBe(followUpSession.sessionKey);
      expect(activationSession.sessionKey).toBe(`${base}:thread:${originalTs}`);
    });
  });
});
