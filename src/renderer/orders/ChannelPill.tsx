import { useI18n } from "../shell/i18n";

/**
 * The order-channel flag. Online and POS get their own colours (distinct from the green/red/amber
 * status pills) so the two channels can be told apart at a glance in any order list.
 */
export function ChannelPill({ channel }: { channel: string }) {
  const { t } = useI18n();
  if (channel === "online") {
    return <span className="pill pill--channel-online">{t("orders.view.online")}</span>;
  }
  if (channel === "pos") {
    return <span className="pill pill--channel-pos">{t("orders.view.pos")}</span>;
  }
  return <span className="pill">{channel}</span>;
}
