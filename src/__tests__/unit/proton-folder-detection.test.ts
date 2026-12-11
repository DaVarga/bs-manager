import fs from "fs-extra";
import os from "os";
import path from "path";
import { LinuxService } from "main/services/linux.service";

jest.mock("electron", () => ({ app: { getPath: () => "" } }));
jest.mock("electron-log", () => ({ info: jest.fn(), debug: jest.fn(), error: jest.fn() }));
jest.mock("main/services/installation-location.service", () => ({
    InstallationLocationService: { getInstance: jest.fn(() => ({})) },
}));
jest.mock("main/services/static-configuration.service", () => ({
    StaticConfigurationService: { getInstance: jest.fn(() => ({})) },
}));
jest.mock("main/helpers/os.helpers", () => ({ BsmShellLog: { Command: 1 }, bsmExec: jest.fn() }));

describe("LinuxService Proton detection", () => {
    const realArch = process.arch;
    let root: string;
    let steamPath: string;

    const service = () => Reflect.construct(LinuxService, []) as LinuxService;
    const setArch = (arch: string) => Object.defineProperty(process, "arch", { value: arch });

    function addProton(parent: string, name: string, opts: { arm64?: boolean; buildTime?: number } = {}): string {
        const folder = path.join(parent, name);
        const wine = opts.arm64 ? path.join("files", "bin-arm64", "wine") : path.join("files", "bin", "wine64");
        fs.outputFileSync(path.join(folder, "proton"), "", { mode: 0o755 });
        fs.outputFileSync(path.join(folder, wine), "", { mode: 0o755 });
        if (opts.buildTime) {
            fs.outputFileSync(path.join(folder, "version"), `${opts.buildTime} ${name}\n`);
        }
        return folder;
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "bsm-proton-"));
        steamPath = path.join(root, ".steam", "steam");
        fs.ensureDirSync(path.join(steamPath, "steamapps", "common"));
        setArch("x64");
    });

    afterEach(() => {
        setArch(realArch);
        fs.removeSync(root);
    });

    it("finds nothing when Steam has no Proton", () => {
        fs.ensureDirSync(path.join(steamPath, "steamapps", "common", "Beat Saber"));

        expect(service().detectProtonFolder(steamPath)).toBeUndefined();
        expect(service().detectProtonFolder(path.join(root, "no-steam"))).toBeUndefined();
    });

    it("picks the newest build", () => {
        const common = path.join(steamPath, "steamapps", "common");
        addProton(common, "Proton 9.0", { buildTime: 1700000000 });
        const newest = addProton(common, "Proton 10.0", { buildTime: 1800000000 });
        addProton(common, "Proton without version");

        expect(service().detectProtonFolder(steamPath)).toBe(newest);
    });

    it("looks in the other Steam libraries and the custom compatibility tools", () => {
        const library = path.join(root, "sdcard");
        fs.outputFileSync(
            path.join(steamPath, "steamapps", "libraryfolders.vdf"),
            `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${steamPath}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${library}"\n\t}\n}\n`
        );
        const inLibrary = addProton(path.join(library, "steamapps", "common"), "Proton 9.0", { buildTime: 1700000000 });

        expect(service().detectProtonFolder(steamPath)).toBe(inLibrary);

        const custom = addProton(path.join(steamPath, "compatibilitytools.d"), "GE-Proton10-1", { buildTime: 1800000000 });

        expect(service().detectProtonFolder(steamPath)).toBe(custom);
    });

    it("prefers the build for this CPU over a newer one", () => {
        const common = path.join(steamPath, "steamapps", "common");
        const x64 = addProton(common, "Proton 11.0", { buildTime: 1900000000 });
        const arm64 = addProton(common, "Proton 11.0 (ARM64)", { arm64: true, buildTime: 1800000000 });

        expect(service().detectProtonFolder(steamPath)).toBe(x64);
        setArch("arm64");
        expect(service().detectProtonFolder(steamPath)).toBe(arm64);
    });

    it("skips folders whose Proton binaries are not executable", () => {
        const common = path.join(steamPath, "steamapps", "common");
        const broken = addProton(common, "Proton 10.0", { buildTime: 1800000000 });
        fs.chmodSync(path.join(broken, "proton"), 0o644);
        const working = addProton(common, "Proton 9.0", { buildTime: 1700000000 });

        expect(service().detectProtonFolder(steamPath)).toBe(working);
    });
});
