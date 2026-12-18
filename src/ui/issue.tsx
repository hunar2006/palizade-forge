// SPDX-License-Identifier: MIT
import React from "react";
import ForgeReconciler from "@forge/react";
import { ScanView } from "./ScanView";

ForgeReconciler.render(
  <React.StrictMode>
    <ScanView kind="issue" />
  </React.StrictMode>,
);
