// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {ProtocolAccessManager} from "../src/security/ProtocolAccessManager.sol";
import {EmergencyManager} from "../src/security/EmergencyManager.sol";
import {AssetRegistry} from "../src/core/AssetRegistry.sol";
import {PairRegistry} from "../src/core/PairRegistry.sol";
import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {TokenFactory} from "../src/tokens/TokenFactory.sol";
import {BondingCurveFactory} from "../src/bonding/BondingCurveFactory.sol";
import {LiquidityManager} from "../src/liquidity/LiquidityManager.sol";
import {FeeManager} from "../src/fees/FeeManager.sol";
import {TreasuryManager} from "../src/fees/TreasuryManager.sol";
import {OracleAdapter} from "../src/oracle/OracleAdapter.sol";
import {IAssetRegistry} from "../src/interfaces/IAssetRegistry.sol";
import {IUniswapV2Router02} from "../src/interfaces/IUniswapV2.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockAggregatorV3} from "../src/mocks/MockAggregatorV3.sol";
import {MockUniswapV2Factory, MockUniswapV2Router} from "../src/mocks/MockUniswapV2.sol";
import {DeployGuards} from "../src/deploy/DeployGuards.sol";

/// @notice Deploys the full PairFi protocol.
///
/// Environment:
///   PRIVATE_KEY            deployer key (also the initial super admin unless SUPER_ADMIN is set)
///   SUPER_ADMIN            address that receives DEFAULT_ADMIN_ROLE (Safe / TimelockController in production)
///   OPERATOR               optional address granted every operational role (local/testnet convenience)
///   UNISWAP_V2_ROUTER      real Uniswap V2 router address; when unset a local mock AMM is deployed
///   DEPLOY_TEST_ASSETS     "true":
///                            local  → deploy labelled TEST-* MockERC20s
///                            46630  → register official WETH/USDG with TEST mock oracles (no fake WETH/USDG)
///   GRADUATION_TARGET_USD  graduation target in whole USD (default 100000)
///   PAIRFI_GRADUATION_MODE required: "V2_LEGACY_TEST" (explicit test/legacy) or "V4"
///   PAIRFI_I_INTEND_TO_REDEPLOY_46630  unmistakable override for an intentional 46630 migration
///   PAIRFI_DEPLOY_DRY_RUN   "true": simulate and write deployments/<chainId>.dry-run.json.
///                          Does not replace the active deployments/<chainId>.json manifest.
///   PAIRFI_V4_POOL_MANAGER / PAIRFI_V4_HOOK / PAIRFI_V4_LOCKER / PAIRFI_V4_LIQUIDITY_MANAGER
///                                      required and fail-closed when mode is V4
///
/// Robinhood Mainnet (4663) deploy remains blocked. Future 4663 requires V4 and the official
/// PoolManager 0x8366a39CC670B4001A1121B8F6A443A643e40951 — random env PMs are rejected.
/// This script does not enable a real 4663 deploy.
///
/// Robinhood Testnet (46630) notes:
///   - No documented Chainlink feeds. Quotes use MockAggregatorV3 marked TEST_MOCK.
///   - No Uniswap V2 on this chain. A PairFi mock AMM is deployed for graduation wiring only.
///
/// Writes deployments/<chainId>.json which the frontend, indexer and admin portal read.
contract Deploy is Script {
    struct Addresses {
        address accessManager;
        address emergencyManager;
        address assetRegistry;
        address pairRegistry;
        address feeManager;
        address treasury;
        address oracleAdapter;
        address tokenFactory;
        address curveFactory;
        address liquidityManager;
        address factory;
        address uniswapRouter;
        address uniswapFactory;
        address v4LiquidityManager;
    }

    struct Env {
        uint256 pk;
        address deployer;
        address superAdmin;
        address operator;
        address router;
        bool testAssets;
        uint256 graduationUsd;
        DeployGuards.GraduationMode graduationMode;
        address v4PoolManager;
        address v4Hook;
        address v4Locker;
        address v4LiquidityManager;
    }

    function run() external {
        Env memory env = _readEnv();
        DeployGuards.assertMainnetDeployBlocked(block.chainid);
        DeployGuards.assertTestnetRedeployAllowed(
            block.chainid, vm.envOr("PAIRFI_I_INTEND_TO_REDEPLOY_46630", false)
        );
        DeployGuards.assertGraduationModeForChain(block.chainid, env.graduationMode);
        if (env.graduationMode == DeployGuards.GraduationMode.V4) {
            DeployGuards.assertV4Addresses(
                block.chainid, env.v4PoolManager, env.v4Hook, env.v4Locker, env.v4LiquidityManager
            );
        }

        vm.startBroadcast(env.pk);
        Addresses memory a = _deployCore(env);
        _grantOperatorRoles(a, env.operator);
        string memory assetsJson = "[]";
        if (env.testAssets) {
            assetsJson = block.chainid == 46630
                ? _registerOfficialTestnetQuotes(a, env.deployer, env.superAdmin)
                : _deployTestAssets(a, env.deployer, env.superAdmin);
        }
        _handOverAdmin(a, env);
        vm.stopBroadcast();

        uint256 startBlock = _rpcStartBlock();
        console2.log("Deploy chainId", block.chainid);
        console2.log("Deploy startBlock", startBlock);
        _writeDeployment(a, env, assetsJson, startBlock);
    }

    /// @dev Prefer the live JSON-RPC head so the indexer startBlock is not the simulated EVM number.
    function _rpcStartBlock() internal returns (uint256) {
        try vm.rpcJson("eth_blockNumber", "[]") returns (string memory data) {
            uint256 head = _parseRpcHexUint(data);
            if (head > 0) return head;
        } catch {}
        if (block.chainid == 46630) {
            try vm.rpcJson(vm.rpcUrl("robinhood_testnet"), "eth_blockNumber", "[]") returns (string memory data) {
                uint256 head = _parseRpcHexUint(data);
                if (head > 0) return head;
            } catch {}
        }
        return block.number;
    }

    function _parseRpcHexUint(string memory data) internal pure returns (uint256) {
        bytes memory b = bytes(data);
        if (b.length >= 2 && b[0] == '"' && b[b.length - 1] == '"') {
            bytes memory inner = new bytes(b.length - 2);
            for (uint256 i = 0; i < inner.length; i++) {
                inner[i] = b[i + 1];
            }
            data = string(inner);
        }
        return vm.parseUint(data);
    }

    function _readEnv() internal view returns (Env memory env) {
        env.pk = vm.envUint("PRIVATE_KEY");
        env.deployer = vm.addr(env.pk);
        env.superAdmin = vm.envOr("SUPER_ADMIN", env.deployer);
        env.operator = vm.envOr("OPERATOR", address(0));
        env.router = vm.envOr("UNISWAP_V2_ROUTER", address(0));
        env.testAssets = vm.envOr("DEPLOY_TEST_ASSETS", false);
        env.graduationUsd = vm.envOr("GRADUATION_TARGET_USD", uint256(100_000)) * 1e18;
        env.graduationMode = DeployGuards.parseMode(vm.envString("PAIRFI_GRADUATION_MODE"));
        env.v4PoolManager = vm.envOr("PAIRFI_V4_POOL_MANAGER", address(0));
        env.v4Hook = vm.envOr("PAIRFI_V4_HOOK", address(0));
        env.v4Locker = vm.envOr("PAIRFI_V4_LOCKER", address(0));
        env.v4LiquidityManager = vm.envOr("PAIRFI_V4_LIQUIDITY_MANAGER", address(0));
    }

    function _deployCore(Env memory env) internal returns (Addresses memory a) {
        // deployer holds admin during wiring, then hands over to superAdmin
        a.accessManager = address(new ProtocolAccessManager(env.deployer));
        a.emergencyManager = address(new EmergencyManager(a.accessManager));
        a.assetRegistry = address(new AssetRegistry(a.accessManager, a.emergencyManager));
        a.pairRegistry = address(new PairRegistry(a.accessManager));
        // 30 bps creator + 95 bps protocol = 1.25% total. Launch fee 0 (FREE). $1 USD secondary activation fee.
        console2.log("FeeManager init: creatorBps=30 protocolBps=95 launchFee=0 secondaryActivationUsd=1e18");
        a.feeManager = address(new FeeManager(a.accessManager, 30, 95, 0, 1 ether));
        a.treasury = address(new TreasuryManager(a.accessManager));
        a.oracleAdapter = address(new OracleAdapter(a.accessManager, a.assetRegistry, 1 days));
        a.tokenFactory = address(new TokenFactory(a.accessManager));
        a.curveFactory = address(new BondingCurveFactory(a.accessManager));

        if (env.router == address(0)) {
            MockUniswapV2Factory uniFactory = new MockUniswapV2Factory();
            a.uniswapRouter = address(new MockUniswapV2Router(address(uniFactory)));
            a.uniswapFactory = address(uniFactory);
            console2.log("Deployed LOCAL mock AMM (not for production)");
        } else {
            a.uniswapRouter = env.router;
            a.uniswapFactory = IUniswapV2Router02(env.router).factory();
        }

        a.liquidityManager = address(new LiquidityManager(a.accessManager, a.pairRegistry, a.uniswapRouter, a.treasury));

        if (env.graduationMode == DeployGuards.GraduationMode.V2_LEGACY_TEST) {
            console2.log("Graduation mode: V2_LEGACY_TEST (explicit test/legacy only; V4 disabled)");
            a.v4LiquidityManager = address(0);
        } else {
            console2.log("Graduation mode: V4 (fail-closed; required addresses validated)");
            a.v4LiquidityManager = env.v4LiquidityManager;
        }

        a.factory = address(
            new PairFiFactory(
                PairFiFactory.Deps({
                    accessManager: a.accessManager,
                    assetRegistry: a.assetRegistry,
                    pairRegistry: a.pairRegistry,
                    feeManager: a.feeManager,
                    emergencyManager: a.emergencyManager,
                    oracleAdapter: a.oracleAdapter,
                    tokenFactory: a.tokenFactory,
                    curveFactory: a.curveFactory,
                    liquidityManager: a.liquidityManager,
                    v4LiquidityManager: env.graduationMode == DeployGuards.GraduationMode.V4
                        ? env.v4LiquidityManager
                        : address(0),
                    treasury: a.treasury
                }),
                PairFiFactory.LaunchConfig({
                    totalSupply: 1_000_000_000 ether, graduationTargetUsd: env.graduationUsd, virtualQuoteBps: 2_500
                })
            )
        );

        PairRegistry(a.pairRegistry).setFactory(a.factory);
        TokenFactory(a.tokenFactory).setLaunchFactory(a.factory);
        BondingCurveFactory(a.curveFactory).setLaunchFactory(a.factory);
    }

    function _grantOperatorRoles(Addresses memory a, address operator) internal {
        if (operator == address(0)) return;
        ProtocolAccessManager access = ProtocolAccessManager(a.accessManager);
        access.grantRole(access.ASSET_MANAGER_ROLE(), operator);
        access.grantRole(access.RISK_MANAGER_ROLE(), operator);
        access.grantRole(access.FEE_MANAGER_ROLE(), operator);
        access.grantRole(access.TREASURY_MANAGER_ROLE(), operator);
        access.grantRole(access.EMERGENCY_ROLE(), operator);
        access.grantRole(access.OPERATIONS_ROLE(), operator);
    }

    function _handOverAdmin(Addresses memory a, Env memory env) internal {
        if (env.superAdmin == env.deployer) return;
        ProtocolAccessManager access = ProtocolAccessManager(a.accessManager);
        access.grantRole(access.DEFAULT_ADMIN_ROLE(), env.superAdmin);
        access.renounceRole(access.DEFAULT_ADMIN_ROLE(), env.deployer);
    }

    function _writeDeployment(Addresses memory a, Env memory env, string memory assetsJson, uint256 startBlock)
        internal
    {
        string memory network =
            block.chainid == 46630 ? "robinhood-testnet" : block.chainid == 31337 ? "local" : "unknown";
        string memory json = "deployment";
        vm.serializeUint(json, "chainId", block.chainid);
        vm.serializeString(json, "network", network);
        vm.serializeUint(json, "startBlock", startBlock);
        vm.serializeAddress(json, "accessManager", a.accessManager);
        vm.serializeAddress(json, "emergencyManager", a.emergencyManager);
        vm.serializeAddress(json, "assetRegistry", a.assetRegistry);
        vm.serializeAddress(json, "pairRegistry", a.pairRegistry);
        vm.serializeAddress(json, "feeManager", a.feeManager);
        vm.serializeAddress(json, "treasury", a.treasury);
        vm.serializeAddress(json, "oracleAdapter", a.oracleAdapter);
        vm.serializeAddress(json, "tokenFactory", a.tokenFactory);
        vm.serializeAddress(json, "curveFactory", a.curveFactory);
        vm.serializeAddress(json, "liquidityManager", a.liquidityManager);
        vm.serializeAddress(json, "factory", a.factory);
        vm.serializeAddress(json, "uniswapRouter", a.uniswapRouter);
        vm.serializeAddress(json, "uniswapFactory", a.uniswapFactory);
        vm.serializeAddress(json, "v4LiquidityManager", a.v4LiquidityManager);
        vm.serializeString(
            json,
            "graduationMode",
            env.graduationMode == DeployGuards.GraduationMode.V4 ? "V4" : "V2_LEGACY_TEST"
        );
        vm.serializeString(json, "uniswapKind", env.router == address(0) ? "TEST_MOCK_AMM" : "EXTERNAL_ROUTER");
        vm.serializeString(json, "oracleKind", env.testAssets ? "TEST_MOCK_AGGREGATOR" : "NONE");
        vm.serializeAddress(json, "superAdmin", env.superAdmin);
        bool dryRun = vm.envOr("PAIRFI_DEPLOY_DRY_RUN", false);
        if (dryRun) vm.serializeBool(json, "dryRun", true);
        string memory out = vm.serializeUint(json, "deployedAt", block.timestamp);

        string memory chain = vm.toString(block.chainid);
        if (dryRun) {
            vm.writeJson(out, string.concat("deployments/", chain, ".dry-run.json"));
            vm.writeFile(string.concat("deployments/", chain, ".test-assets.dry-run.json"), assetsJson);
            console2.log("DRY RUN: wrote deployments/%s.dry-run.json (active manifest unchanged)", chain);
            return;
        }
        _archiveExistingManifest(chain);
        vm.writeJson(out, string.concat("deployments/", chain, ".json"));
        vm.writeFile(string.concat("deployments/", chain, ".test-assets.json"), assetsJson);
        console2.log("Deployment written to deployments/%s.json", chain);
    }

    /// @dev Copy the live manifest aside before replacing it. Existing archive files are not overwritten.
    function _archiveExistingManifest(string memory chain) internal {
        string memory path = string.concat("deployments/", chain, ".json");
        try vm.readFile(path) returns (string memory existing) {
            string memory start = vm.toString(block.timestamp);
            try vm.parseJsonUint(existing, ".startBlock") returns (uint256 sb) {
                start = vm.toString(sb);
            } catch {}
            string memory dest = string.concat("deployments/archive/", chain, "-legacy-", start, ".json");
            try vm.readFile(dest) returns (string memory) {
                dest = string.concat(
                    "deployments/archive/", chain, "-legacy-", start, "-", vm.toString(block.timestamp), ".json"
                );
            } catch {}
            vm.writeFile(dest, existing);
            console2.log("Archived previous deployment to %s", dest);
            string memory assetsPath = string.concat("deployments/", chain, ".test-assets.json");
            try vm.readFile(assetsPath) returns (string memory assets) {
                vm.writeFile(
                    string.concat("deployments/archive/", chain, "-legacy-", start, ".test-assets.json"), assets
                );
            } catch {}
        } catch {}
    }

    function _deployTestAssets(Addresses memory a, address deployer, address feedOwner)
        internal
        returns (string memory arr)
    {
        ProtocolAccessManager access = ProtocolAccessManager(a.accessManager);
        AssetRegistry assetRegistry = AssetRegistry(a.assetRegistry);

        bool grantedAsset = _ensureRole(access, access.ASSET_MANAGER_ROLE(), deployer);
        bool grantedRisk = _ensureRole(access, access.RISK_MANAGER_ROLE(), deployer);
        arr = _deployTestAssetList(assetRegistry, deployer, feedOwner);
        if (grantedAsset) access.revokeRole(access.ASSET_MANAGER_ROLE(), deployer);
        if (grantedRisk) access.revokeRole(access.RISK_MANAGER_ROLE(), deployer);
    }

    function _deployTestAssetList(AssetRegistry assetRegistry, address deployer, address feedOwner)
        internal
        returns (string memory arr)
    {
        string[5] memory symbols = ["TBTC", "TETH", "TGOLD", "TNVDA", "TUSDG"];
        string[5] memory names = ["Test Bitcoin", "Test Ether", "Test Gold", "Test NVDA Stock Token", "Test USDG"];
        uint8[5] memory decimals = [8, 18, 18, 18, 6];
        int256[5] memory prices = [int256(65_000e8), int256(3_200e8), int256(2_400e8), int256(180e8), int256(1e8)];
        IAssetRegistry.AssetType[5] memory types = [
            IAssetRegistry.AssetType.CRYPTO,
            IAssetRegistry.AssetType.CRYPTO,
            IAssetRegistry.AssetType.COMMODITY,
            IAssetRegistry.AssetType.STOCK_TOKEN,
            IAssetRegistry.AssetType.STABLECOIN
        ];

        arr = "[";
        for (uint256 i = 0; i < symbols.length; i++) {
            arr = string.concat(
                arr,
                i == 0 ? "" : ",",
                _deployOneTestAsset(
                    assetRegistry, deployer, feedOwner, symbols[i], names[i], decimals[i], prices[i], types[i]
                )
            );
        }
        arr = string.concat(arr, "]");
    }

    /// @dev Official Robinhood Testnet ERC-20s (docs.robinhood.com/chain/contracts) + TEST mock oracles.
    ///      Does not deploy fake WETH/USDG. Oracles are not production Chainlink feeds.
    function _registerOfficialTestnetQuotes(Addresses memory a, address deployer, address feedOwner)
        internal
        returns (string memory arr)
    {
        ProtocolAccessManager access = ProtocolAccessManager(a.accessManager);
        bool grantedAsset = _ensureRole(access, access.ASSET_MANAGER_ROLE(), deployer);
        bool grantedRisk = _ensureRole(access, access.RISK_MANAGER_ROLE(), deployer);
        arr = _registerWethUsdg(AssetRegistry(a.assetRegistry), feedOwner);
        if (grantedAsset) access.revokeRole(access.ASSET_MANAGER_ROLE(), deployer);
        if (grantedRisk) access.revokeRole(access.RISK_MANAGER_ROLE(), deployer);
        console2.log("Registered official testnet WETH + USDG with TEST mock oracles");
    }

    function _registerWethUsdg(AssetRegistry assetRegistry, address feedOwner) internal returns (string memory arr) {
        address weth = 0x7943e237c7F95DA44E0301572D358911207852Fa;
        address usdg = 0x7E955252E15c84f5768B83c41a71F9eba181802F;
        string memory wethJson = _registerExistingQuote(
            assetRegistry,
            weth,
            IAssetRegistry.AssetType.CRYPTO,
            "WETH",
            "WETH (Robinhood Testnet token; TEST mock oracle, not a production feed)",
            int256(3_200e8),
            feedOwner
        );
        string memory usdgJson = _registerExistingQuote(
            assetRegistry,
            usdg,
            IAssetRegistry.AssetType.STABLECOIN,
            "USDG",
            "USDG (Robinhood Testnet token; TEST mock oracle, not a production feed)",
            int256(1e8),
            feedOwner
        );
        arr = string.concat("[", wethJson, ",", usdgJson, "]");
    }

    function _registerExistingQuote(
        AssetRegistry assetRegistry,
        address token,
        IAssetRegistry.AssetType assetType,
        string memory symbol,
        string memory name,
        int256 price,
        address feedOwner
    ) internal returns (string memory) {
        MockAggregatorV3 feed = new MockAggregatorV3(8, string.concat("TEST MOCK ", symbol, " / USD"), price);
        feed.setAlwaysFresh(true);
        if (feedOwner != address(0) && feedOwner != feed.owner()) {
            feed.transferOwnership(feedOwner);
        }
        assetRegistry.addAsset(
            token, assetType, symbol, name, address(feed), IAssetRegistry.VerificationLevel.EXPERIMENTAL
        );
        assetRegistry.approveAsset(token);
        return string.concat(
            '{"symbol":"',
            symbol,
            '","token":"',
            vm.toString(token),
            '","feed":"',
            vm.toString(address(feed)),
            '","officialToken":true,"oracleKind":"TEST_MOCK"}'
        );
    }

    function _deployOneTestAsset(
        AssetRegistry assetRegistry,
        address deployer,
        address feedOwner,
        string memory symbol,
        string memory name,
        uint8 decimals,
        int256 price,
        IAssetRegistry.AssetType assetType
    ) internal returns (string memory) {
        MockERC20 token = new MockERC20(name, symbol, decimals);
        MockAggregatorV3 feed = new MockAggregatorV3(8, string.concat(symbol, " / USD"), price);
        feed.setAlwaysFresh(true);
        if (feedOwner != address(0) && feedOwner != feed.owner()) {
            feed.transferOwnership(feedOwner);
        }
        assetRegistry.addAsset(
            address(token), assetType, symbol, name, address(feed), IAssetRegistry.VerificationLevel.EXPERIMENTAL
        );
        assetRegistry.approveAsset(address(token));
        token.mint(deployer, 1_000_000 * (10 ** decimals));
        return string.concat(
            '{"symbol":"',
            symbol,
            '","token":"',
            vm.toString(address(token)),
            '","feed":"',
            vm.toString(address(feed)),
            '"}'
        );
    }

    /// @dev Grant `role` only if missing. Returns true when this call granted it so the caller can revoke
    ///      without stripping a role the operator/super-admin already holds (testnet one-wallet deploys).
    function _ensureRole(ProtocolAccessManager access, bytes32 role, address account) internal returns (bool granted) {
        if (access.hasRole(role, account)) return false;
        access.grantRole(role, account);
        return true;
    }
}
