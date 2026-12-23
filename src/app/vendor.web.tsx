import { useState } from "react"
import { ActivityIndicator, View, type ViewStyle } from "react-native"
import { router } from "expo-router"
import Head from "expo-router/head"
import type { PurchasesOffering } from "react-native-purchases"

import { Button } from "@/components/Button"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { useAuthAccess } from "@/features/auth/AuthContext"
import {
  STORE_PRODUCT_IDS,
  VENDOR_PRODUCT_IDS,
  type CommercialProductId,
} from "@/features/billing/config"
import { packageForCommercialProduct, useRevenueCat } from "@/features/billing/RevenueCatContext"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { MAX_VENDOR_SYNC_RECORDS } from "../../convex/lib/syncLimits"

type TextTx = React.ComponentProps<typeof Text>["tx"]
type TextTxOptions = React.ComponentProps<typeof Text>["txOptions"]

type TierBullet = {
  tx: TextTx
  txOptions?: TextTxOptions
}

const VENDOR_BULLETS: readonly TierBullet[] = [
  { tx: "account:vendor.vendorBulletPro" },
  { tx: "account:vendor.vendorBulletSync", txOptions: { limit: MAX_VENDOR_SYNC_RECORDS } },
  { tx: "account:vendor.vendorBulletWorkflow" },
  { tx: "account:vendor.vendorBulletExports" },
]

const STORE_BULLETS: readonly TierBullet[] = [
  { tx: "account:vendor.storeBulletVendor", txOptions: { limit: MAX_VENDOR_SYNC_RECORDS } },
  { tx: "account:vendor.storeBulletShape" },
  { tx: "account:vendor.storeBulletMultiStaff" },
  { tx: "account:vendor.storeBulletPos" },
]

export default function VendorRoute() {
  const { themed } = useAppTheme()
  const auth = useAuthAccess()
  const billing = useRevenueCat()
  const [purchasing, setPurchasing] = useState<CommercialProductId | null>(null)

  const canPurchase =
    auth.isSignedIn &&
    !billing.isCountPro &&
    billing.configured &&
    !billing.isLoading &&
    billing.isReady

  const copy = {
    pageTitle: translate("account:vendor.pageTitle"),
    signInPrompt: auth.configurationMessage || translate("account:vendor.signInPrompt"),
    purchasesUnavailable:
      billing.configurationMessage || translate("account:vendor.purchasesUnavailable"),
    loadingPlans: translate("account:vendor.loadingPlans"),
  }

  async function purchase(productId: CommercialProductId) {
    setPurchasing(productId)
    try {
      await billing.purchase(productId)
    } finally {
      setPurchasing(null)
    }
  }

  return (
    <>
      <Head>
        <title>{copy.pageTitle}</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <Screen
        preset="auto"
        contentInset="standard"
        header={{
          titleTx: "account:vendor.title",
          collapseTitle: false,
          onBack: () => router.dismissTo("/"),
        }}
      >
        <View style={themed($content)}>
          <View style={themed($section)}>
            <Text tx="account:vendor.headline" preset="heading" accessibilityRole="header" />
            <Text tx="account:vendor.description" tone="dim" />
          </View>

          <View style={themed($tiersGrid)}>
            <TierCard
              testID="vendor-tier-card"
              badgeTx="account:vendor.vendorBadge"
              titleTx="account:vendor.vendorTitle"
              descriptionTx="account:vendor.vendorDescription"
              bullets={VENDOR_BULLETS}
              offering={billing.vendorOffering}
              monthlyProductId={VENDOR_PRODUCT_IDS.monthly}
              yearlyProductId={VENDOR_PRODUCT_IDS.yearly}
              unavailableTx="account:vendor.vendorUnavailable"
              unavailableTestID="vendor-plans-unavailable"
              monthlyButtonTestID="vendor-choose-monthly-button"
              yearlyButtonTestID="vendor-choose-yearly-button"
              canPurchase={canPurchase}
              hasError={Boolean(billing.error)}
              purchasing={purchasing}
              highlighted
              onPurchase={purchase}
            />
            <TierCard
              testID="store-tier-card"
              badgeTx="account:vendor.storeBadge"
              titleTx="account:vendor.storeTitle"
              descriptionTx="account:vendor.storeDescription"
              bullets={STORE_BULLETS}
              offering={billing.storeOffering}
              monthlyProductId={STORE_PRODUCT_IDS.monthly}
              yearlyProductId={STORE_PRODUCT_IDS.yearly}
              unavailableTx="account:vendor.storeUnavailable"
              unavailableTestID="store-plans-unavailable"
              monthlyButtonTestID="store-choose-monthly-button"
              yearlyButtonTestID="store-choose-yearly-button"
              canPurchase={canPurchase}
              hasError={Boolean(billing.error)}
              purchasing={purchasing}
              onPurchase={purchase}
            />
          </View>

          <View style={themed($section)}>
            {!auth.isSignedIn ? (
              <View style={themed($card)}>
                <Text text={copy.signInPrompt} />
                <Button
                  testID="vendor-sign-in-button"
                  preset="primary"
                  tx="account:signIn"
                  disabled={!auth.configured || !auth.isLoaded}
                  onPress={auth.openAuth}
                />
              </View>
            ) : billing.isStore ? (
              <View style={themed($card)}>
                <Text tx="account:vendor.alreadyStore" />
                <Button
                  testID="vendor-manage-subscription-button"
                  tx="account:vendor.manageSubscription"
                  onPress={() => void billing.presentCustomerCenter()}
                />
              </View>
            ) : billing.isVendor ? (
              <View style={themed($card)}>
                <Text tx="account:vendor.alreadyVendor" />
                <Button
                  testID="vendor-manage-subscription-button"
                  tx="account:vendor.manageSubscription"
                  onPress={() => void billing.presentCustomerCenter()}
                />
              </View>
            ) : billing.isCountPro ? (
              <View style={themed($card)}>
                <Text tx="account:vendor.alreadyPro" />
                <Button
                  testID="vendor-manage-subscription-button"
                  tx="account:vendor.manageSubscription"
                  onPress={() => void billing.presentCustomerCenter()}
                />
              </View>
            ) : !billing.configured ? (
              <Text text={copy.purchasesUnavailable} accessibilityRole="alert" />
            ) : billing.isLoading || !billing.isReady ? (
              <View style={themed($loadingRow)}>
                <ActivityIndicator accessibilityLabel={copy.loadingPlans} />
                <Text tx="account:vendor.loadingPlans" tone="dim" />
              </View>
            ) : null}

            {billing.error ? <Text text={billing.error} accessibilityRole="alert" /> : null}
          </View>
        </View>
      </Screen>
    </>
  )
}

function TierCard({
  testID,
  badgeTx,
  titleTx,
  descriptionTx,
  bullets,
  offering,
  monthlyProductId,
  yearlyProductId,
  unavailableTx,
  unavailableTestID,
  monthlyButtonTestID,
  yearlyButtonTestID,
  canPurchase,
  hasError,
  purchasing,
  highlighted = false,
  onPurchase,
}: {
  testID: string
  badgeTx: TextTx
  titleTx: TextTx
  descriptionTx: TextTx
  bullets: readonly TierBullet[]
  offering: PurchasesOffering | null
  monthlyProductId: CommercialProductId
  yearlyProductId: CommercialProductId
  unavailableTx: TextTx
  unavailableTestID: string
  monthlyButtonTestID: string
  yearlyButtonTestID: string
  canPurchase: boolean
  hasError: boolean
  purchasing: CommercialProductId | null
  highlighted?: boolean
  onPurchase: (productId: CommercialProductId) => Promise<void>
}) {
  const { themed } = useAppTheme()
  const monthlyPackage = packageForCommercialProduct(offering, monthlyProductId)
  const yearlyPackage = packageForCommercialProduct(offering, yearlyProductId)
  const hasPlans = Boolean(monthlyPackage || yearlyPackage)
  const showCheckout = canPurchase && (hasPlans || !hasError)

  return (
    <View style={[themed($tierCard), highlighted && themed($highlightedCard)]} testID={testID}>
      <View style={themed($tierHeader)}>
        <Text tx={badgeTx} size="xs" preset="formLabel" tone="dim" />
        <Text tx={titleTx} preset="subheading" accessibilityRole="header" aria-level={2} />
        <Text tx={descriptionTx} size="sm" tone="dim" />
      </View>

      <View style={themed($list)}>
        {bullets.map((bullet) => (
          <BulletItem key={bullet.tx} tx={bullet.tx} txOptions={bullet.txOptions} />
        ))}
      </View>

      {showCheckout ? (
        <View style={themed($tierCheckout)}>
          {!hasPlans ? (
            <Text tx={unavailableTx} size="xs" tone="dim" testID={unavailableTestID} />
          ) : (
            <View style={themed($planOptions)}>
              {monthlyPackage ? (
                <View style={themed($planOption)}>
                  <Text
                    tx="account:vendor.monthlyPrice"
                    txOptions={{ price: monthlyPackage.product.priceString }}
                    preset="subheading"
                  />
                  <Text tx="account:vendor.monthlyRenews" size="xs" tone="dim" />
                  <Button
                    testID={monthlyButtonTestID}
                    preset="secondary"
                    tx={
                      purchasing === monthlyProductId
                        ? "account:vendor.openingCheckout"
                        : "account:vendor.chooseMonthly"
                    }
                    disabled={Boolean(purchasing)}
                    onPress={() => void onPurchase(monthlyProductId)}
                  />
                </View>
              ) : null}
              {yearlyPackage ? (
                <View style={themed($planOption)}>
                  <Text
                    tx="account:vendor.yearlyPrice"
                    txOptions={{ price: yearlyPackage.product.priceString }}
                    preset="subheading"
                  />
                  <Text tx="account:vendor.yearlyRenews" size="xs" tone="dim" />
                  <Button
                    testID={yearlyButtonTestID}
                    preset="primary"
                    tx={
                      purchasing === yearlyProductId
                        ? "account:vendor.openingCheckout"
                        : "account:vendor.chooseYearly"
                    }
                    disabled={Boolean(purchasing)}
                    onPress={() => void onPurchase(yearlyProductId)}
                  />
                </View>
              ) : null}
            </View>
          )}
        </View>
      ) : null}
    </View>
  )
}

function BulletItem({ tx, txOptions }: TierBullet) {
  const { themed } = useAppTheme()
  return (
    <View style={themed($bulletRow)}>
      <View style={themed($bulletDot)} />
      <Text tx={tx} txOptions={txOptions} style={$bulletText} />
    </View>
  )
}

const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.md,
  width: "100%",
  maxWidth: 920,
  alignSelf: "center",
  paddingBottom: spacing.xl,
})

const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.sm,
})

const $tiersGrid: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.md,
  alignItems: "stretch",
})

const $tierCard: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexGrow: 1,
  flexBasis: 320,
  gap: spacing.md,
  padding: spacing.md,
  borderRadius: 12,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.surface,
})

const $highlightedCard: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
})

const $tierHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
})

const $tierCheckout: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  marginTop: "auto",
  paddingTop: spacing.md,
  borderTopWidth: 1,
  borderColor: colors.separator,
})

const $planOptions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.sm,
})

const $planOption: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
})

const $card: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.sm,
  padding: spacing.md,
  borderRadius: 12,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.surface,
})

const $list: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
})

const $bulletRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "flex-start",
  gap: spacing.sm,
})

const $bulletDot: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 6,
  height: 6,
  borderRadius: 3,
  marginTop: 9,
  backgroundColor: colors.tint,
})

const $bulletText = { flex: 1 }

const $loadingRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.sm,
})
