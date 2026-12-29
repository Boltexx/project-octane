fn main() {
    let lua = "../../vendor/lua-5.4.9";
    println!("cargo:rerun-if-changed={lua}");
    println!("cargo:rerun-if-changed=src/runtime.c");
    let mut build = cc::Build::new();
    build.include(lua).file("src/runtime.c");
    // Keep the OS, file, module, coroutine and debug libraries out of the binary.
    for unit in [
        "lapi", "lauxlib", "lbaselib", "lcode", "lctype", "ldebug", "ldo", "ldump", "lfunc", "lgc",
        "llex", "lmathlib", "lmem", "lobject", "lopcodes", "lparser", "lstate", "lstring",
        "lstrlib", "ltable", "ltablib", "ltm", "lundump", "lutf8lib", "lvm", "lzio",
    ] {
        build.file(format!("{lua}/{unit}.c"));
    }
    if build.get_compiler().is_like_msvc() {
        build
            .flag("/guard:cf")
            .define("_CRT_SECURE_NO_WARNINGS", None);
    }
    build.compile("octane_lua");
}
