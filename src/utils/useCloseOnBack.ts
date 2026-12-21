import { useContext, useEffect, useEffectEvent, useState } from "react"
import { BackHandler } from "react-native"
import { NavigationContext } from "expo-router/react-navigation"

/** why: overlays are plain views, so nothing else consumes Android Back and it would leave the app. While open and focused, Back calls `onClose`; BackHandler runs the newest listener first, so the last overlay opened closes first. */
export function useCloseOnBack(open: boolean, onClose: () => void) {
  const focused = useScreenFocused()
  const listening = open && focused
  const close = useEffectEvent(onClose)
  useEffect(() => {
    if (!listening) return
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      close()
      return true
    })
    return () => subscription.remove()
  }, [listening])
}

/** why: useIsFocused throws outside a navigator, and overlays render there in component tests, so a missing screen counts as focused. */
function useScreenFocused() {
  const navigation = useContext(NavigationContext)
  const [focused, setFocused] = useState(true)
  useEffect(() => {
    if (!navigation) {
      setFocused(true)
      return
    }
    const sync = () => setFocused(navigation.isFocused())
    sync()
    const offFocus = navigation.addListener("focus", sync)
    const offBlur = navigation.addListener("blur", sync)
    return () => {
      offFocus()
      offBlur()
    }
  }, [navigation])
  return focused
}
