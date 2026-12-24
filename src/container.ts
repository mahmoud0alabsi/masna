// Masna running from its Docker image (ghcr.io/mahmoud0alabsi/masna). The image sets MASNA_IN_CONTAINER=1.
// Inside the image Masna drives the host's Docker through its socket, so two things differ from a local run:
//  - its servers listen on 0.0.0.0 inside the container; the published ports keep them on the host's 127.0.0.1;
//  - every folder it hands to `docker run -v` is read by the host's Docker on the host, so MASNA_HOME must be
//    mounted at the same path inside and outside the container (doctor checks it).

/** Whether this process runs in Masna's Docker image. */
export const inContainer = (env: NodeJS.ProcessEnv = process.env): boolean => env.MASNA_IN_CONTAINER === '1';

/** The fixed port `masna github-app create` serves its page on inside the image (published as 127.0.0.1:4601). */
export const SETUP_PORT = 4601;

/** The image the doctor's same-path check runs: tiny, and pulled once. */
export const PROBE_IMAGE = 'busybox:1.37';

/**
 * Whether the Mac app started this engine. It listens on this computer only and shows its own window, so
 * the dashboard asks for no password there, even when .env has one for running Masna elsewhere.
 */
export const inDesktopApp = (env: NodeJS.ProcessEnv = process.env): boolean => env.MASNA_DESKTOP === '1';
