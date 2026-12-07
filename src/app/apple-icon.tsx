import { iconResponse } from "@/lib/icon-image";
export const size = { width: 180, height: 180 };
export const contentType = "image/png";
export default function AppleIcon() { return iconResponse(180, false, true); }
