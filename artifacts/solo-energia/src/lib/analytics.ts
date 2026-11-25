import { KANBAN_STAGES, type KanbanStage } from "./homologacao-api";

type AnalyticsData = Record<string, string | number | boolean>;

declare global {
  interface Window {
    umami?: {
      track(name: string, data?: AnalyticsData): void;
    };
  }
}

export function trackEvent(name: string, data?: AnalyticsData): void {
  if (typeof window === "undefined") return;

  try {
    window.umami?.track(name, data);
  } catch {
    // Analytics must never break the app.
  }
}

export function trackHomologacaoStageChanged(
  fromStage: string | null | undefined,
  toStage: string | null | undefined,
): void {
  if (
    !fromStage
    || !toStage
    || fromStage === toStage
    || !KANBAN_STAGES.includes(fromStage as KanbanStage)
    || !KANBAN_STAGES.includes(toStage as KanbanStage)
  ) return;

  trackEvent("homologacao_stage_changed", {
    from_stage: fromStage,
    to_stage: toStage,
  });
}
