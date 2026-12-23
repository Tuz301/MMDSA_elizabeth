/** One person's records must not be on screen, or in memory, for the next. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { expect, it } from "vitest";

import { AuthProvider, useAuth } from "../auth/AuthContext";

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
