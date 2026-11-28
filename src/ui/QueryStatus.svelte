<script lang="ts">
    import { t } from "@/i18n";
    let { loading = false, refreshing = false, error = "", stale = false, empty = false,
        filtered = false, onRetry, onConfigure, onClear }: {
        loading?: boolean; refreshing?: boolean; error?: string; stale?: boolean; empty?: boolean;
        filtered?: boolean; onRetry?: () => void; onConfigure?: () => void; onClear?: () => void;
    } = $props();
</script>

<div class="sn-query-status" aria-live="polite">
    {#if error}
        <div class="sn-query-error" role="status"><span>{stale ? `${t("common.stale")} · ` : ""}{error}</span>{#if onRetry}<button class="b3-button b3-button--text" onclick={onRetry}>{t("common.retry")}</button>{/if}{#if onConfigure}<button class="b3-button b3-button--text" onclick={onConfigure}>{t("sticky.settings")}</button>{/if}</div>
    {:else if loading || empty}
        <div class="sn-query-empty" role="status"><span>{t(loading ? "common.loading" : filtered ? "common.noMatches" : "query.empty")}</span>{#if !loading && filtered && onClear}<button class="b3-button b3-button--text" onclick={onClear}>{t("common.clearFilter")}</button>{/if}</div>
    {:else if refreshing}<span class="sn-query-refresh ariaLabel" role="status" data-position="south" data-tooltip-encoding="none" aria-label={t("common.refreshing")}></span>{/if}
</div>

<style>
    .sn-query-status { position: absolute; inset: 0; z-index: 2; pointer-events: none; }
    .sn-query-error { position: absolute; top: 8px; right: 8px; left: 8px; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--b3-theme-error); border-radius: 8px; background: var(--b3-theme-background); color: var(--b3-theme-error); pointer-events: auto; }
    .sn-query-error > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .sn-query-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 8px; color: var(--b3-theme-on-surface); }
    .sn-query-empty button { pointer-events: auto; }
    .sn-query-refresh { position: absolute; top: 8px; right: 8px; width: 12px; height: 12px; border: 2px solid var(--b3-theme-primary-lighter); border-top-color: var(--b3-theme-primary); border-radius: 50%; animation: spin .8s linear infinite; pointer-events: auto; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .sn-query-refresh { animation: none; border-color: var(--b3-theme-primary); } }
</style>
