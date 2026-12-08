import {
  ApiHttpError,
  type SaveShopSetupStepRequest,
  type ShopSetup,
  type ShopSetupStepId,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { useI18n } from "../shell/i18n";
import { firstUnfinishedStage, savedStages, SETUP_STAGES, SetupError, SetupFrame } from "./parts";
import { BusinessStage, ReviewStage, ShopStage, TeamStage, TillsStage } from "./stages";

type Failure = "conflict" | "rejected" | "uncertain";

/** Continues the one-time setup. Every stage is saved on the server, so either app can pick it up. */
export function ShopSetupScreen({
  client,
  onFinished,
  onSignOut,
}: {
  client: TenantCommerceClient;
  onFinished: () => void;
  onSignOut: () => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<ShopSetup | null>(null);
  const [loadError, setLoadError] = useState<"failed" | "denied" | null>(null);
  const [selected, setSelected] = useState<ShopSetupStepId | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // The last write, kept so "Try again" repeats the same body and key.
  const attempt = useRef<(() => Promise<ShopSetup>) | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setData(await client.getShopSetup());
    } catch (error) {
      setLoadError(error instanceof ApiHttpError && error.status === 403 ? "denied" : "failed");
    }
  }, [client]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial external read
    void load();
  }, [load]);

  const run = async () => {
    if (!attempt.current || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const result = await attempt.current();
      attempt.current = null;
      setData(result);
      setSelected(firstUnfinishedStage(result));
    } catch (error) {
      const status = error instanceof ApiHttpError ? error.status : 0;
      setFailure(
        status === 409 ? "conflict" : status === 400 || status === 422 ? "rejected" : "uncertain",
      );
    } finally {
      setBusy(false);
    }
  };
  const save = (input: SaveShopSetupStepRequest) => {
    const idempotencyKey = crypto.randomUUID();
    attempt.current = () => client.saveShopSetupStep({ ...input, idempotencyKey });
    void run();
  };
  const finish = () => {
    const idempotencyKey = crypto.randomUUID();
    attempt.current = () => client.completeShopSetup({ idempotencyKey });
    void run();
  };
  const refresh = () => {
    attempt.current = null;
    setFailure(null);
    setSelected(null);
    setData(null);
    void load();
  };

  const signOut = (
    <button type="button" className="button button--quiet" onClick={onSignOut}>
      {t("setup.signOut")}
    </button>
  );
  if (loadError === "denied")
    return (
      <SetupFrame
        active="shop"
        done={["business"]}
        title={t("setup.ownerMustFinish")}
        description={t("setup.ownerMustFinishBody")}
        footer={signOut}
      >
        {null}
      </SetupFrame>
    );
  if (!data)
    return (
      <SetupFrame active="shop" done={["business"]} footer={signOut}>
        {loadError ? (
          <SetupError message={t("setup.loadFailed")}>
            <button type="button" className="button" onClick={() => void load()}>
              {t("setup.retry")}
            </button>
          </SetupError>
        ) : (
          <p className="inline-state" role="status">
            {t("setup.loading")}
          </p>
        )}
      </SetupFrame>
    );
  if (data.completed)
    return (
      <SetupFrame
        active="review"
        done={SETUP_STAGES}
        data={data}
        title={t("setup.doneTitle")}
        description={t("setup.doneBody")}
      >
        <button type="button" className="button" onClick={onFinished}>
          {t("setup.open")}
        </button>
      </SetupFrame>
    );

  const active = selected ?? firstUnfinishedStage(data);
  const index = SETUP_STAGES.indexOf(active);
  const stage = { data, onSave: save };
  return (
    <SetupFrame
      active={active}
      done={savedStages(data)}
      data={data}
      onSelect={busy || failure ? undefined : setSelected}
      footer={
        <>
          <p className="muted">{t("setup.savedHint")}</p>
          <div className="button-row">
            {index > 0 && !busy && !failure ? (
              <button
                type="button"
                className="button button--quiet"
                onClick={() => setSelected(SETUP_STAGES[index - 1]!)}
              >
                {t("setup.back")}
              </button>
            ) : null}
            {signOut}
          </div>
        </>
      }
    >
      {busy ? (
        <p className="inline-state" role="status">
          {t("setup.saving")}
        </p>
      ) : failure ? (
        <SetupError
          message={t(
            failure === "conflict"
              ? "setup.conflict"
              : failure === "rejected"
                ? "setup.err.invalid"
                : "setup.err.failed",
          )}
        >
          <button
            type="button"
            className="button"
            onClick={() => {
              if (failure === "conflict") refresh();
              else if (failure === "rejected") setFailure(null);
              else void run();
            }}
          >
            {t(
              failure === "conflict"
                ? "setup.refresh"
                : failure === "rejected"
                  ? "setup.edit"
                  : "setup.retry",
            )}
          </button>
        </SetupError>
      ) : (
        <>
          {active === "business" ? <BusinessStage {...stage} /> : null}
          {active === "shop" ? <ShopStage {...stage} /> : null}
          {active === "tills" ? <TillsStage {...stage} /> : null}
          {active === "team" ? (
            <TeamStage
              data={data}
              client={client}
              onChanged={async () => {
                // If this read fails the list refreshes on the next save; the person was already added.
                const latest = await client.getShopSetup().catch(() => null);
                if (latest) setData(latest);
              }}
              onContinue={() => save({ step: "team", expectedVersion: data.version })}
            />
          ) : null}
          {active === "review" ? (
            <ReviewStage data={data} onChange={setSelected} onFinish={finish} />
          ) : null}
        </>
      )}
    </SetupFrame>
  );
}
