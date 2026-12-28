/** One person's records must not be on screen, or in memory, for the next. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { AuthProvider, useAuth } from "../auth/AuthContext";
import { useIdleSignOut } from "../auth/useIdleSignOut";

it("drops everything fetched when the user changes", () => {
  const client = new QueryClient();
  let auth!: ReturnType<typeof useAuth>;
  function Probe() {
    auth = useAuth();
    return null;
  }
  render(
    <QueryClientProvider client={client}>
      <AuthProvider><Probe /></AuthProvider>
    </QueryClientProvider>,
  );
  act(() => auth.signInWithToken("first-person"));
  client.setQueryData(["clients"], [{ full_name: "Someone" }]);

  act(() => auth.signOut());
  expect(client.getQueryData(["clients"])).toBeUndefined();
});

it("signs out after fifteen minutes without use, also when the computer slept", () => {
  vi.useFakeTimers();
  let auth!: ReturnType<typeof useAuth>;
  function Probe() {
    auth = useAuth();
    useIdleSignOut(true);
    return null;
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider><Probe /></AuthProvider>
    </QueryClientProvider>,
  );
  act(() => auth.signInWithToken("someone"));
  act(() => void vi.advanceTimersByTime(14 * 60_000));
  act(() => void window.dispatchEvent(new Event("keydown")));
  act(() => void vi.advanceTimersByTime(14 * 60_000));
  expect(auth.token).toBe("someone");

  vi.setSystemTime(Date.now() + 60 * 60_000);
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  expect(auth.token).toBeNull();
  expect(auth.authNotice).toContain("15 minutes");
  vi.useRealTimers();
});
