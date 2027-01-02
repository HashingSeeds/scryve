import { useEffect, useState } from "react"
import { Asset } from "expo-asset"

import type { EdgeModel } from "../../../modules/card-text-reader"

/**
 * why: the model ships with the app's code instead of the binary, so an update can bring a better
 * one or new settings to every install that has the native reader.
 */
export function useEdgeModel() {
  const [edgeModel, setEdgeModel] = useState<EdgeModel>()
  useEffect(() => {
    Asset.fromModule(require("@assets/models/card-edges.tflite"))
      .downloadAsync()
      .then(({ localUri }) => {
        if (localUri) setEdgeModel({ model: localUri, reach: 1.6, minScore: 0.5 })
      })
      // why: without the model, the camera finds cards the older way.
      .catch(() => undefined)
  }, [])
  return edgeModel
}
