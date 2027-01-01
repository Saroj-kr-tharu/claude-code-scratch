import { createElement as h, type ReactElement } from "react";
import { Box, Text, useWindowSize } from "ink";
import {
  buildBannerLines,
  buildCompactBannerLines,
  SCENE_HEIGHT,
  SCENE_WIDTH,
} from "../banner.js";

export type BannerProps = {
  columns?: number;
  rows?: number;
  forceCompact?: boolean;
  username?: string | null;
};

export function Banner(props: BannerProps): ReactElement {
  const windowSize = useWindowSize();
  const cols = props.columns ?? windowSize.columns ?? 80;
  const rows = props.rows ?? windowSize.rows ?? 24;

  const useCompact =
    props.forceCompact || cols < SCENE_WIDTH || rows < SCENE_HEIGHT;

  const lines = useCompact
    ? buildCompactBannerLines(cols, props.username)
    : buildBannerLines(cols, props.username);

  return h(
    Box,
    { flexDirection: "column" },
    ...lines.map((line, index) => h(Text, { key: index }, line || " "))
  );
}
