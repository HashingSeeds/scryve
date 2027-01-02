import { useEffect, useRef, useState } from "react"
import { Platform } from "react-native"
import { router, useLocalSearchParams } from "expo-router"
import { useMutation } from "convex/react"
import Head from "expo-router/head"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { hasCountPro, useRevenueCat } from "@/features/billing/RevenueCatContext"
import { FeedbackComposer } from "@/features/feedback/FeedbackComposer"
import { loadFeedbackKey } from "@/features/feedback/feedbackKey"
import { useMyFeedback } from "@/features/feedback/MyFeedbackSource"
import { openSupport, type SupportFix } from "@/features/feedback/supportItems"
import { translate } from "@/i18n/translate"
import { SupportScreen, type SupportScreenProps } from "@/screens/SupportScreen"

import { api } from "../../convex/_generated/api"

export default function SupportRoute() {
  const pageTitle = translate("account:support.pageTitle")
  const { configured } = useAuthAccess()
  return (
    <>
      {Platform.OS === "web" ? (
        <Head>
          <title>{pageTitle}</title>
          <meta name="description" content={translate("account:support.pageDescription")} />
        </Head>
      ) : null}
      {configured ? <LiveSupport /> : <Support feedback={[]} />}
    </>
  )
}

function LiveSupport() {
  const params = useLocalSearchParams<{ message?: string }>()
  const [message, setMessage] = useState(params.message ?? "")
  const feedback = useMyFeedback() ?? []
  const deleteMine = useMutation(api.feedback.deleteMine)
  const [deleteFailed, setDeleteFailed] = useState(false)
  return (
    <Support
      message={message}
      feedback={feedback}
      deleteFailed={deleteFailed}
      composer={(fixes) => (
        <FeedbackComposer message={message} onMessage={setMessage}>
          {fixes}
        </FeedbackComposer>
      )}
      onDeleteAll={() => {
        setDeleteFailed(false)
        loadFeedbackKey()
          .then((key) => deleteMine({ key }))
          .catch(() => setDeleteFailed(true))
      }}
    />
  )
}

function Support({
  message = "",
  deleteFailed = false,
  onDeleteAll = () => undefined,
  ...props
}: Pick<SupportScreenProps, "feedback" | "composer"> &
  Partial<Pick<SupportScreenProps, "message" | "deleteFailed" | "onDeleteAll">>) {
  const fixes = useFixes()
  return (
    <SupportScreen
      {...props}
      message={message}
      deleteFailed={deleteFailed}
      fixResult={fixes.result}
      fixesFirst={fixes.asked}
      onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      onFix={fixes.run}
      onOpen={(item) => openSupport({ to: "thread", id: item._id })}
      onDeleteAll={onDeleteAll}
    />
  )
}

function useFixes() {
  const { fix: asked } = useLocalSearchParams<{ fix?: string }>()
  const billing = useRevenueCat()
  const [result, setResult] = useState<SupportScreenProps["fixResult"]>()
  const [managing, setManaging] = useState(false)

  async function restore() {
    setResult({ fix: "restore", text: translate("feedback:fixes.restore.working") })
    const restored = await billing.restorePurchases()
    setResult({
      fix: "restore",
      text:
        restored.status === "failed"
          ? restored.message
          : translate(
              restored.status === "purchased" && hasCountPro(restored.customerInfo)
                ? "feedback:fixes.restore.done"
                : "feedback:fixes.restore.none",
            ),
    })
  }

  function runFix(fix: SupportFix) {
    if (fix === "restore") return void restore()
    if (fix !== "manage") return openSupport({ to: "fix", fix })
    setResult(undefined)
    setManaging(true)
    void billing.presentCustomerCenter()
  }

  // why: the board's Support tab can't show a fix's result, so it opens this screen to run the one tapped.
  const ranAsked = useRef(false)
  useEffect(() => {
    if (ranAsked.current || !billing.isReady || (asked !== "restore" && asked !== "manage")) return
    ranAsked.current = true
    runFix(asked)
  })

  const manageError = managing ? billing.error : undefined
  return {
    run: runFix,
    asked: asked !== undefined,
    result: manageError ? { fix: "manage" as const, text: manageError } : result,
  }
}
