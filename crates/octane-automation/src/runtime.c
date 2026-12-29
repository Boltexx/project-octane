/* Keep Lua's error unwinding inside a protected C call. No Rust callbacks,
 * browser handles or file names are passed to the interpreter. */
#include "lua.h"
#include "lauxlib.h"
#include "lualib.h"
#include <stdlib.h>
#include <string.h>

#define MEMORY_LIMIT (4u * 1024u * 1024u)

typedef struct {
    const char *source, *input;
    size_t source_len, input_len, tabs;
    unsigned char *out;
    size_t capacity, used, memory;
    unsigned urls, logs, ticks;
} Run;

static void *allocate(void *ud, void *ptr, size_t old, size_t size) {
    Run *r = (Run *)ud;
    /* For a new object Lua passes a type tag instead of the old size. */
    if (!ptr) old = 0;
    if (!size) {
        free(ptr);
        r->memory -= old;
        return NULL;
    }
    if (size > MEMORY_LIMIT - (r->memory - old)) return NULL;
    void *next = realloc(ptr, size);
    if (next) r->memory = r->memory - old + size;
    return next;
}

static Run *context(lua_State *L) {
    void *ud;
    lua_getallocf(L, &ud);
    return (Run *)ud;
}

static void budget(lua_State *L, lua_Debug *ar) {
    (void)ar;
    if (++context(L)->ticks >= 500) luaL_error(L, "Lua instruction limit exceeded");
}

/* A record consists of a type byte, payload and terminating NUL. The parent
 * independently checks the plan and resolves every URL before presenting it. */
static int emit(lua_State *L, int url) {
    Run *r = context(L);
    size_t len;
    if (lua_gettop(L) != 1) return luaL_error(L, "expected one argument");
    if (url) luaL_checktype(L, 1, LUA_TSTRING);
    if (!url && lua_isboolean(L, 1)) lua_pushstring(L, lua_toboolean(L, 1) ? "true" : "false");
    const char *value = luaL_checklstring(L, -1, &len);
    if (url && (++r->urls > 12 || len == 0 || len > 2048))
        return luaL_error(L, "use at most 12 URLs of 1 to 2048 bytes each");
    if (!url && (++r->logs > 32 || len > 512))
        return luaL_error(L, "use at most 32 log messages of up to 512 bytes each");
    if (memchr(value, 0, len) || r->capacity - r->used < len + 2)
        return luaL_error(L, "invalid Lua output");
    r->out[r->used++] = url ? 'U' : 'L';
    memcpy(r->out + r->used, value, len);
    r->used += len;
    r->out[r->used++] = 0;
    return 0;
}

static int open_tab(lua_State *L) { return emit(L, 1); }
static int log_line(lua_State *L) { return emit(L, 0); }

static int input(lua_State *L) {
    Run *r = context(L);
    lua_pushlstring(L, r->input, r->input_len);
    return 1;
}

static int tab_count(lua_State *L) {
    lua_pushinteger(L, (lua_Integer)context(L)->tabs);
    return 1;
}

static int encode(lua_State *L) {
    static const char hex[] = "0123456789ABCDEF";
    luaL_Buffer b;
    size_t n;
    const unsigned char *s = (const unsigned char *)luaL_checklstring(L, 1, &n);
    if (n > 2048) return luaL_error(L, "encode expects at most 2048 bytes");
    luaL_buffinit(L, &b);
    for (size_t i = 0; i < n; ++i) {
        unsigned char c = s[i];
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
            (c >= '0' && c <= '9') || (c && strchr("-._~", c))) {
            luaL_addchar(&b, c);
        } else {
            luaL_addchar(&b, '%');
            luaL_addchar(&b, hex[c >> 4]);
            luaL_addchar(&b, hex[c & 15]);
        }
    }
    luaL_pushresult(&b);
    return 1;
}

static int run(lua_State *L) {
    static const luaL_Reg api[] = {
        {"input", input}, {"tab_count", tab_count}, {"open", open_tab},
        {"log", log_line}, {"encode", encode}, {NULL, NULL}
    };
    /* No pcall/xpcall, coroutines or metatable access. A script cannot
     * intercept the instruction-limit error or install finalizers. */
    static const char *base[] = {
        "_VERSION", "assert", "error", "ipairs", "next", "pairs", "select",
        "tonumber", "tostring", "type", NULL
    };
    Run *r = context(L);
    luaL_requiref(L, "_G", luaopen_base, 0);
    lua_newtable(L);
    for (int i = 0; base[i]; ++i) {
        lua_getfield(L, -2, base[i]);
        lua_setfield(L, -2, base[i]);
    }
    luaL_newlib(L, api);
    lua_setfield(L, -2, "octane");
    luaopen_table(L);
    lua_setfield(L, -2, "table");
    luaopen_utf8(L);
    lua_setfield(L, -2, "utf8");
    luaopen_math(L);
    lua_pushnil(L); lua_setfield(L, -2, "random");
    lua_pushnil(L); lua_setfield(L, -2, "randomseed");
    lua_setfield(L, -2, "math");
    /* The string metatable also indexes this table. */
    luaopen_string(L);
    lua_pushnil(L); lua_setfield(L, -2, "dump");
    lua_pushnil(L); lua_setfield(L, -2, "pack");
    lua_pushnil(L); lua_setfield(L, -2, "packsize");
    lua_pushnil(L); lua_setfield(L, -2, "unpack");
    lua_setfield(L, -2, "string");
    if (luaL_loadbufferx(L, r->source, r->source_len, "@automation.lua", "t") != LUA_OK)
        return lua_error(L);
    lua_pushvalue(L, -2);
    if (!lua_setupvalue(L, -2, 1)) return luaL_error(L, "missing script environment");
    lua_sethook(L, budget, LUA_MASKCOUNT, 1000);
    lua_call(L, 0, 0);
    return 0;
}

int octane_lua_run(const char *source, size_t source_len,
                   const char *argument, size_t input_len, size_t tabs,
                   unsigned char *out, size_t capacity) {
    Run r = {source, argument, source_len, input_len, tabs, out, capacity, 0, 0, 0, 0, 0};
    lua_State *L = lua_newstate(allocate, &r);
    if (!L) {
        if (capacity >= sizeof("Lua unavailable")) memcpy(out, "Lua unavailable", sizeof("Lua unavailable"));
        return -1;
    }
    lua_pushcfunction(L, run);
    int status = lua_pcall(L, 0, 0, 0);
    if (status != LUA_OK && capacity) {
        const char *message = lua_type(L, -1) == LUA_TSTRING ? lua_tostring(L, -1) : "Lua script failed";
        size_t n = strlen(message);
        if (n > capacity - 1) n = capacity - 1;
        memcpy(out, message, n);
        out[n] = 0;
    }
    lua_close(L);
    return status == LUA_OK ? (int)r.used : -1;
}
