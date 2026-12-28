/**
 * Query and mutation hooks, one per API operation the dashboard uses.
 *
 * Two conventions run through this module. Reads poll: the dashboard's whole
 * purpose is that an unacknowledged positive is seen within minutes, so the
 * worklists refresh themselves rather than waiting for a reload. Writes
 * invalidate broadly: a result entry moves an infant, a linkage, an alert
 * and the summary at once, and a stale panel that says the work is still
 * outstanding trains supervisors to distrust the screen.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { api, query } from "./client";
import type {
  Alert,
  ArtLinkage,
  Client,
  EidAppointment,
  EidSample,
  Facility,
  FacilityMonths,
  GeospatialAnomaly,
  HomeVisit,
  Infant,
  Me,
  MentorMother,
  MetricsSummary,
  Paginated,
  Reminders,
  SyncBatch,
} from "./types";

const WORKLIST_REFRESH_MS = 60_000;

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/api/v1/accounts/me/"),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useMetricsSummary() {
  return useQuery({
    queryKey: ["metrics-summary"],
    queryFn: () => api.get<MetricsSummary>("/api/v1/metrics/summary/"),
    refetchInterval: WORKLIST_REFRESH_MS,
  });
}

export function useFacilityMonths() {
  return useQuery({
    queryKey: ["facility-months"],
    queryFn: () => api.get<FacilityMonths>("/api/v1/metrics/facilities/"),
    staleTime: 5 * 60_000,
  });
}

// -- Alerts -----------------------------------------------------------------

export function useAlerts(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["alerts", filters],
    queryFn: () =>
      api.get<Paginated<Alert>>(`/api/v1/alerts/${query({ ...filters })}`),
    refetchInterval: WORKLIST_REFRESH_MS,
  });
}

function useInvalidator(keys: string[][]) {
  const client = useQueryClient();
  return () => keys.forEach((key) => void client.invalidateQueries({ queryKey: key }));
}

export function useAcknowledgeAlert() {
  const invalidate = useInvalidator([["alerts"], ["metrics-summary"]]);
  return useMutation({
    meta: { done: "Alert acknowledged." },
    mutationFn: (id: string) => api.post<Alert>(`/api/v1/alerts/${id}/acknowledge/`),
    onSuccess: invalidate,
  });
}

export function useResolveAlert() {
  const invalidate = useInvalidator([["alerts"], ["metrics-summary"]]);
  return useMutation({
    meta: { done: "Alert resolved." },
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      api.post<Alert>(`/api/v1/alerts/${id}/resolve/`, { note }),
    onSuccess: invalidate,
  });
}

// -- EID --------------------------------------------------------------------

const EID_KEYS = [["samples"], ["appointments"], ["linkages"], ["infants"], ["alerts"], ["metrics-summary"]];

export function useSamples(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["samples", filters],
    queryFn: () =>
      api.get<Paginated<EidSample>>(`/api/v1/eid/samples/${query({ ...filters })}`),
    refetchInterval: WORKLIST_REFRESH_MS,
  });
}

/** One sample. The row that was tapped shows at once, and is then refreshed. */
export function useSample(id: string | null, known?: EidSample) {
  return useQuery({
    queryKey: ["samples", "one", id],
    queryFn: () => api.get<EidSample>(`/api/v1/eid/samples/${id}/`),
    enabled: id !== null,
    placeholderData: known,
  });
}

export function useAppointments(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["appointments", filters],
    queryFn: () =>
      api.get<Paginated<EidAppointment>>(
        `/api/v1/eid/appointments/${query({ ...filters })}`,
      ),
    refetchInterval: WORKLIST_REFRESH_MS,
  });
}

export function useLinkages(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["linkages", filters],
    queryFn: () =>
      api.get<Paginated<ArtLinkage>>(`/api/v1/eid/linkages/${query({ ...filters })}`),
    refetchInterval: WORKLIST_REFRESH_MS,
  });
}

export function useRegisterSample() {
  const invalidate = useInvalidator(EID_KEYS);
  return useMutation({
    meta: { done: "Sample recorded. The appointment is marked attended." },
    mutationFn: (body: {
      appointment: string;
      sample_identifier: string;
      collected_on: string;
      dispatched_on?: string;
      laboratory_name?: string;
    }) => api.post<EidSample>("/api/v1/eid/samples/", body),
    onSuccess: invalidate,
  });
}

export function useEnterResult() {
  const invalidate = useInvalidator(EID_KEYS);
  return useMutation({
    meta: { done: "Result saved. It now needs acknowledgement." },
    mutationFn: ({
      id,
      ...body
    }: {
      id: string;
      result: string;
      result_issued_on: string;
      laboratory_name?: string;
    }) => api.post<EidSample>(`/api/v1/eid/samples/${id}/result/`, body),
    onSuccess: invalidate,
  });
}

export function useAcknowledgeSample() {
  const invalidate = useInvalidator(EID_KEYS);
  return useMutation({
    meta: { done: "Result acknowledged. Next: inform the caregiver." },
    mutationFn: (id: string) => api.post<EidSample>(`/api/v1/eid/samples/${id}/acknowledge/`),
    onSuccess: invalidate,
  });
}

export function useCaregiverInformed() {
  const invalidate = useInvalidator(EID_KEYS);
  return useMutation({
    meta: { done: "Recorded that the caregiver was informed." },
    mutationFn: (id: string) =>
      api.post<EidSample>(`/api/v1/eid/samples/${id}/caregiver-informed/`),
    onSuccess: invalidate,
  });
}

export function useUpdateLinkage() {
  const invalidate = useInvalidator(EID_KEYS);
  return useMutation({
    meta: { done: "Treatment linkage saved." },
    mutationFn: ({ id, ...body }: { id: string } & Partial<ArtLinkage>) =>
      api.patch<ArtLinkage>(`/api/v1/eid/linkages/${id}/`, body),
    onSuccess: invalidate,
  });
}

export function useAppointmentAction() {
  const invalidate = useInvalidator(EID_KEYS);
  return useMutation({
    meta: { done: "Appointment updated." },
    mutationFn: ({
      id,
      action,
      body,
    }: {
      id: string;
      action: "attended" | "missed" | "reschedule";
      body?: Record<string, string>;
    }) => api.post<EidAppointment>(`/api/v1/eid/appointments/${id}/${action}/`, body),
    onSuccess: invalidate,
  });
}

// -- Registry ---------------------------------------------------------------

export function useClients(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["clients", filters],
    queryFn: () =>
      api.get<Paginated<Client>>(
        `/api/v1/registry/clients/${query({ ...filters })}`,
      ),
  });
}

export function useInfants(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["infants", filters],
    queryFn: () =>
      api.get<Paginated<Infant>>(
        `/api/v1/registry/infants/${query({ ...filters })}`,
      ),
  });
}

export function useMentorMothers() {
  return useQuery({
    queryKey: ["mentor-mothers"],
    queryFn: () =>
      api.get<Paginated<MentorMother>>("/api/v1/registry/mentor-mothers/?limit=200"),
    staleTime: 5 * 60_000,
  });
}

export function useMentorMotherList(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["mentor-mothers", filters],
    queryFn: () =>
      api.get<Paginated<MentorMother>>(
        `/api/v1/registry/mentor-mothers/${query({ ...filters })}`,
      ),
  });
}

// -- WhatsApp reminders -----------------------------------------------------

export function useReminders() {
  return useQuery({
    queryKey: ["reminders"],
    queryFn: () => api.get<Reminders>("/api/v1/messaging/reminders/"),
  });
}

/** An administrator pauses or starts one automatic reminder, for every site. */
export function useSwitchReminder() {
  const invalidate = useInvalidator([["reminders"]]);
  return useMutation({
    meta: { done: "Reminder changed for every site." },
    mutationFn: ({ key, on }: { key: string; on: boolean }) =>
      api.patch(`/api/v1/messaging/reminders/${key}/`, { on }),
    onSuccess: invalidate,
  });
}

/** A mentor mother starts or stops her own. */
export function useSwitchMyReminders() {
  const invalidate = useInvalidator([["me"]]);
  return useMutation({
    meta: { done: "Saved." },
    mutationFn: (on: boolean) => api.patch("/api/v1/messaging/reminders/mine/", { on }),
    onSuccess: invalidate,
  });
}

/** A supervisor records what a mentor mother said about reminders. */
export function useRecordAgreement() {
  const invalidate = useInvalidator([["mentor-mothers"]]);
  return useMutation({
    meta: { done: "Saved." },
    mutationFn: ({ id, agreed }: { id: string; agreed: boolean }) =>
      api.patch<MentorMother>(`/api/v1/registry/mentor-mothers/${id}/`, {
        whatsapp_agreed: agreed,
      }),
    onSuccess: invalidate,
  });
}

export function useFacilities() {
  return useQuery({
    queryKey: ["facilities"],
    queryFn: () => api.get<Paginated<Facility>>("/api/v1/registry/facilities/?limit=200"),
    staleTime: 5 * 60_000,
  });
}

export function useEnrolClient() {
  const invalidate = useInvalidator([["clients"]]);
  return useMutation({
    meta: { done: "Client enrolled." },
    mutationFn: (body: Record<string, unknown>) =>
      api.post<Client>("/api/v1/registry/clients/", body),
    onSuccess: invalidate,
  });
}

export function useRegisterInfant() {
  const invalidate = useInvalidator([["infants"], ["appointments"]]);
  return useMutation({
    meta: { done: "Infant registered. The testing schedule is created." },
    mutationFn: (body: Record<string, unknown>) =>
      api.post<Infant>("/api/v1/registry/infants/", body),
    onSuccess: invalidate,
  });
}

// -- Visits -----------------------------------------------------------------

export function useVisits(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["visits", filters],
    queryFn: () =>
      api.get<Paginated<HomeVisit>>(
        `/api/v1/visits/records/${query({ ...filters })}`,
      ),
    refetchInterval: WORKLIST_REFRESH_MS,
  });
}

export function useReviewVisit() {
  const invalidate = useInvalidator([["visits"], ["alerts"], ["metrics-summary"]]);
  return useMutation({
    meta: { done: "Review saved." },
    mutationFn: ({ id, review_outcome }: { id: string; review_outcome: string }) =>
      api.post<HomeVisit>(`/api/v1/visits/records/${id}/review/`, { review_outcome }),
    onSuccess: invalidate,
  });
}

export function useAnomalies(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["anomalies", filters],
    queryFn: () =>
      api.get<Paginated<GeospatialAnomaly>>(
        `/api/v1/visits/anomalies/${query({ ...filters })}`,
      ),
    refetchInterval: WORKLIST_REFRESH_MS,
  });
}

export function useAnomalyDisposition() {
  const invalidate = useInvalidator([["anomalies"]]);
  return useMutation({
    meta: { done: "Review saved." },
    mutationFn: ({
      id,
      disposition,
      review_note,
    }: {
      id: string;
      disposition: string;
      review_note: string;
    }) =>
      api.post<GeospatialAnomaly>(`/api/v1/visits/anomalies/${id}/disposition/`, {
        disposition,
        review_note,
      }),
    onSuccess: invalidate,
  });
}

export function useSyncBatches(filters: Record<string, string | undefined>) {
  return useQuery({
    queryKey: ["sync-batches", filters],
    queryFn: () =>
      api.get<Paginated<SyncBatch>>(`/api/v1/visits/sync-batches/${query(filters)}`),
    refetchInterval: WORKLIST_REFRESH_MS,
  });
}
