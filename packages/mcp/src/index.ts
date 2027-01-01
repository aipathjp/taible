/** @ai-path/tb-mcp — expose a Taible grid to AI agents via a tool registry. */

export {
  createGridTools,
  formatValue,
  type GridTool,
} from './tools.js';
export {
  MAX_RANGE_CELLS, MAX_TEXT_LENGTH, MAX_OUTPUT_LENGTH,
  type GridToolBounds, type GridToolName, type GridToolPolicy, type GridToolRequest,
} from './policy.js';
export { ToolDispatcher, type ToolCallResult } from './dispatcher.js';
export { GridToolSession, type GridToolGrant, type GridToolSessionOptions } from './session.js';
