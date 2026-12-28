/** A list that failed to load must never look like a list with nothing in it. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { UseQueryResult } from "@tanstack/react-query";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";

import type { Paginated } from "../api/types";
import { Worklist, useListState } from "../components/ui";
import { asCode, words } from "../lib/format";
import { OverviewPage } from "../pages/OverviewPage";

type Row = { id: string };
const columns = [{ head: "Infant", cell: (row: Row) => row.id }];

function List({ query }: { query: Partial<UseQueryResult<Paginated<Row>>> }) {
  return (
    <Worklist
      label="Infants"
      query={{ refetch: vi.fn(), error: null, ...query } as UseQueryResult<Paginated<Row>>}
      list={useListState()}
      empty="No infant is awaiting treatment."
      columns={columns}
    />
  );
}
const page = (rows: Row[], count = rows.length) =>
  ({ count, results: rows, next: null, previous: null }) as Paginated<Row>;

it("does not claim there is no work when the request failed", () => {
  const refetch = vi.fn();
  render(<List query={{ error: new Error("The server returned 500."), refetch }} />);
  expect(screen.queryByText(/No infant/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refetch).toHaveBeenCalled();
});

it("does not claim there is no work while loading", () => {
  render(<List query={{}} />);
  expect(screen.queryByText(/No infant/)).toBeNull();
  expect(screen.getByRole("status")).toBeInTheDocument();
});

it("keeps old rows after a failed refresh, and says that they are old", () => {
  render(<List query={{ data: page([{ id: "B1" }]), error: new Error("x"), dataUpdatedAt: Date.now() }} />);
  expect(screen.getByText("B1")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(/Not updated since \d\d:\d\d/);
});

it("says there is no work only when the server said so", () => {
  render(<List query={{ data: page([]) }} />);
  expect(screen.getByText("No infant is awaiting treatment.")).toBeInTheDocument();
});

it("offers the rows past the first page", () => {
  render(<List query={{ data: page([{ id: "B1" }], 120) }} />);
  expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
});

it("shows no reassurance on the overview when the figures cannot load", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <Routes>
          <Route element={<Outlet context={{ may_enter_clinical_data: true }} />}>
            <Route index element={<OverviewPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findAllByRole("alert")).toHaveLength(2);
  expect(screen.queryByText(/Every positive result has been seen/)).toBeNull();
  vi.unstubAllGlobals();
});

it("sends a programme code to the server and never a name", () => {
  expect(asCode(" CL-OGU-01-0042 ")).toBe("CL-OGU-01-0042");
  expect(asCode("BKRWMQTX")).toBe("BKRWMQTX");
  for (const name of ["Amina", "Blessing", "Amina Bello", "Bola"]) expect(asCode(name)).toBe("");
});

it("writes server values as words", () => {
  expect(words("OUT_OF_RANGE")).toBe("Out of range");
  expect(words("LTFU")).toBe("Lost to follow-up");
});
