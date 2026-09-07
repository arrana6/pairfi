// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseTest} from "./BaseTest.t.sol";
import {AssetRegistry} from "../src/core/AssetRegistry.sol";
import {IAssetRegistry} from "../src/interfaces/IAssetRegistry.sol";
import {ProtocolControlled} from "../src/security/ProtocolControlled.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockAggregatorV3} from "../src/mocks/MockAggregatorV3.sol";

contract AssetRegistryTest is BaseTest {
    MockERC20 internal gold;
    MockAggregatorV3 internal goldFeed;

    function setUp() public override {
        super.setUp();
        gold = new MockERC20("Gold (test)", "TGOLD", 18);
        goldFeed = new MockAggregatorV3(8, "XAU / USD", 2400e8);
    }

    function test_addAsset_startsPending_andReadsDecimals() public {
        vm.prank(assetManager);
        assetRegistry.addAsset(
            address(gold),
            IAssetRegistry.AssetType.COMMODITY,
            "TGOLD",
            "Gold (test)",
            address(goldFeed),
            IAssetRegistry.VerificationLevel.VERIFIED
        );
        IAssetRegistry.Asset memory a = assetRegistry.getAsset(address(gold));
        assertEq(uint8(a.status), uint8(IAssetRegistry.AssetStatus.PENDING));
        assertEq(a.decimals, 18);
        assertEq(a.chainId, block.chainid);
        assertFalse(assetRegistry.isActiveQuote(address(gold)));
        assertEq(assetRegistry.assetCount(), 3);
    }

    function test_addAsset_requiresAssetManagerRole() public {
        bytes32 role = access.ASSET_MANAGER_ROLE();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtocolControlled.Unauthorized.selector, role, alice));
        assetRegistry.addAsset(
            address(gold),
            IAssetRegistry.AssetType.COMMODITY,
            "TGOLD",
            "Gold",
            address(goldFeed),
            IAssetRegistry.VerificationLevel.VERIFIED
        );
    }

    function test_addAsset_rejectsDuplicate() public {
        vm.prank(assetManager);
        vm.expectRevert(abi.encodeWithSelector(AssetRegistry.AssetAlreadyRegistered.selector, address(nvda)));
        assetRegistry.addAsset(
            address(nvda),
            IAssetRegistry.AssetType.STOCK_TOKEN,
            "TNVDA",
            "NVDA",
            address(nvdaFeed),
            IAssetRegistry.VerificationLevel.VERIFIED
        );
    }

    function test_approve_requiresRiskManager_and_fourEyes() public {
        vm.prank(assetManager);
        assetRegistry.addAsset(
            address(gold),
            IAssetRegistry.AssetType.COMMODITY,
            "TGOLD",
            "Gold",
            address(goldFeed),
            IAssetRegistry.VerificationLevel.VERIFIED
        );
        vm.prank(assetManager);
        vm.expectRevert();
        assetRegistry.approveAsset(address(gold));

        vm.prank(riskManager);
        assetRegistry.approveAsset(address(gold));
        assertTrue(assetRegistry.isActiveQuote(address(gold)));
    }

    function test_pause_unpause_lifecycle() public {
        vm.prank(riskManager);
        assetRegistry.pauseAsset(address(nvda), "oracle review");
        assertFalse(assetRegistry.isActiveQuote(address(nvda)));
        assertEq(uint8(assetRegistry.getAsset(address(nvda)).status), uint8(IAssetRegistry.AssetStatus.PAUSED));

        // emergency role can also pause
        vm.prank(emergency);
        assetRegistry.pauseAsset(address(usdg), "incident");

        vm.prank(riskManager);
        assetRegistry.unpauseAsset(address(nvda));
        assertTrue(assetRegistry.isActiveQuote(address(nvda)));
    }

    function test_pause_invalidTransition() public {
        vm.prank(riskManager);
        assetRegistry.pauseAsset(address(nvda), "x");
        vm.prank(riskManager);
        vm.expectRevert(
            abi.encodeWithSelector(
                AssetRegistry.InvalidStatusTransition.selector,
                IAssetRegistry.AssetStatus.PAUSED,
                IAssetRegistry.AssetStatus.PAUSED
            )
        );
        assetRegistry.pauseAsset(address(nvda), "x");
    }

    function test_deprecate_isSuperAdminOnly_andTerminal() public {
        vm.prank(riskManager);
        vm.expectRevert();
        assetRegistry.deprecateAsset(address(nvda), "eol");

        vm.prank(admin);
        assetRegistry.deprecateAsset(address(nvda), "eol");
        assertFalse(assetRegistry.isActiveQuote(address(nvda)));

        vm.prank(riskManager);
        vm.expectRevert();
        assetRegistry.unpauseAsset(address(nvda));
    }

    function test_setOracle_isSuperAdminOnly() public {
        vm.prank(assetManager);
        vm.expectRevert();
        assetRegistry.setOracle(address(nvda), address(goldFeed));

        vm.prank(admin);
        assetRegistry.setOracle(address(nvda), address(goldFeed));
        assertEq(assetRegistry.getAsset(address(nvda)).oracle, address(goldFeed));
    }

    function test_registryPaused_blocksAddAndApprove() public {
        vm.prank(emergency);
        emergencyManager.pauseAssetRegistry();

        vm.prank(assetManager);
        vm.expectRevert(AssetRegistry.RegistryPaused.selector);
        assetRegistry.addAsset(
            address(gold),
            IAssetRegistry.AssetType.COMMODITY,
            "TGOLD",
            "Gold",
            address(goldFeed),
            IAssetRegistry.VerificationLevel.VERIFIED
        );
    }

    function test_allAssets() public view {
        IAssetRegistry.Asset[] memory list = assetRegistry.allAssets();
        assertEq(list.length, 2);
        assertEq(list[0].token, address(nvda));
        assertEq(list[1].token, address(usdg));
        assertEq(list[1].decimals, 6);
    }
}
