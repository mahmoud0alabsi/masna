// The buttons and small forms of setup, for the Get started page, the Settings page and the
// Workflow editor: build the agents' image, sign in to Claude, save a key, turn the pipeline on,
// add the policy file, say who approves plans. Each lives in its own file under ./setup; the
// engine does the work and keeps its state, so a reload or a second tab shows the same.

export { ApproverForm } from './setup/ApproverForm';
export { BuildImage } from './setup/BuildImage';
export { ClaudeSignIn } from './setup/ClaudeSignIn';
export { KeyForm } from './setup/KeyForm';
export { PipelineForm } from './setup/PipelineForm';
export { PolicyForm } from './setup/PolicyForm';
export { useSetupWork, type SetupWork } from './setup/useSetupWork';
