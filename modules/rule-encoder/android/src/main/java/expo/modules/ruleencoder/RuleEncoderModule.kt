package expo.modules.ruleencoder

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.FileInputStream
import java.nio.channels.FileChannel
import org.tensorflow.lite.Interpreter

class RuleEncoderModule : Module() {
  private var interpreter: Interpreter? = null

  override fun definition() = ModuleDefinition {
    Name("RuleEncoder")

    AsyncFunction("encode") { ids: IntArray ->
      val encoder = interpreter ?: load().also { interpreter = it }
      val vector = Array(1) { FloatArray(encoder.getOutputTensor(0).shape()[1]) }
      encoder.run(arrayOf(ids), vector)
      vector[0]
    }

    OnDestroy {
      interpreter?.close()
      interpreter = null
    }
  }

  private fun load(): Interpreter {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    val model =
      context.assets.openFd("rule-encoder.tflite").use { file ->
        FileInputStream(file.fileDescriptor).channel.use {
          it.map(FileChannel.MapMode.READ_ONLY, file.startOffset, file.declaredLength)
        }
      }
    return Interpreter(model, Interpreter.Options().setNumThreads(2))
  }
}
