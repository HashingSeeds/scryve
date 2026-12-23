import Svg, { Path, Rect } from "react-native-svg"

import { decorativeSvgProps } from "@/utils/decorativeSvgProps"

// why: the app icon's art (assets/images/app-icon-source.svg) without its background, so it sits on either theme.
export function ScryveMark({ size }: { size: number }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="54 54 404 404"
      {...decorativeSvgProps({ accessible: false })}
    >
      <Rect x={54} y={54} width={197} height={197} rx={54} fill="#B85636" />
      <Rect x={261} y={54} width={197} height={197} rx={54} fill="#41476E" />
      <Rect x={54} y={261} width={197} height={197} rx={54} fill="#39755C" />
      <Rect x={261} y={261} width={197} height={197} rx={54} fill="#94632D" />
      <Path
        d="M241.44 174.58Q256 164 270.56 174.58L328.93 216.99Q343.5 227.57 337.93 244.69L315.64 313.31Q310.08 330.43 292.08 330.43L219.92 330.43Q201.92 330.43 196.36 313.31L174.07 244.69Q168.5 227.57 183.07 216.99Z"
        fill="#36333D"
        stroke="#000000"
        strokeWidth={14}
        strokeLinejoin="round"
      />
      <Path
        d="M226 230h60M226 256h60M226 282h60"
        stroke="#F4F2F1"
        strokeWidth={10}
        strokeLinecap="round"
      />
    </Svg>
  )
}
