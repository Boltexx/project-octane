// Linux builds do not compile yet, so stop before Cargo with a clear note.
if (process.platform === "linux") {
  console.error(
    "Octane Browser isn't available on Linux yet.",
  );
  process.exit(1);
}
