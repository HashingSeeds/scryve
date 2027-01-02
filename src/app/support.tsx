import { Platform } from "react-native"
import { router } from "expo-router"
import Head from "expo-router/head"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { useFeedbackSummary } from "@/features/feedback/FeedbackSummarySource"
import { openSupport } from "@/features/feedback/supportItems"
import { translate } from "@/i18n/translate"
import { SupportScreen, type SupportScreenProps } from "@/screens/SupportScreen"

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
      {configured ? <LiveSupport /> : <StaticSupport />}
    </>
  )
}

function LiveSupport() {
  return <Support {...useFeedbackSummary()} />
}

function StaticSupport() {
  return <Support unread={0} hasFeedback={false} />
}

function Support(props: Pick<SupportScreenProps, "unread" | "hasFeedback">) {
  return (
    <SupportScreen
      {...props}
      onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      onOpen={openSupport}
    />
  )
}
