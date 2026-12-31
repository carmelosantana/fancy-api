/** The desktop app runs Fancy for one person, on their own computer. It sets this variable itself. */
export const isDesktop = () => process.env.FANCY_DESKTOP === "1";
