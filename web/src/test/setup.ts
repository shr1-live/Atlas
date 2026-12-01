import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// Slow machines: give async queries more time before they fail.
configure({ asyncUtilTimeout: 10000 });
