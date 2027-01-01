// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// One deployment represents whole units of one demo asset.
contract AssetUnits is ERC20 {
    address public immutable issuer;
    bytes32 public immutable documentHash;
    uint256 public immutable cap;
    uint256 public issued;
    mapping(address => bool) public eligible;
    bool public paused;

    event Eligibility(address indexed holder, bool allowed);
    event PauseChanged(bool paused);
    event Redeemed(address indexed holder, uint256 units);

    modifier onlyIssuer() {
        require(msg.sender == issuer, "issuer only");
        _;
    }

    constructor(string memory name_, string memory symbol_, bytes32 digest, uint256 limit)
        ERC20(name_, symbol_)
    {
        require(digest != 0 && limit > 0, "invalid asset");
        issuer = msg.sender;
        documentHash = digest;
        cap = limit;
    }

    function decimals() public pure override returns (uint8) { return 0; }

    function setEligible(address holder, bool allowed) external onlyIssuer {
        require(holder != address(0), "zero holder");
        eligible[holder] = allowed;
        emit Eligibility(holder, allowed);
    }

    function setPaused(bool state) external onlyIssuer {
        paused = state;
        emit PauseChanged(state);
    }

    function issue(address to, uint256 units) external onlyIssuer {
        require(units > 0 && units <= cap - issued, "invalid issuance");
        issued += units;
        _mint(to, units);
    }

    function redeem(uint256 units) external {
        require(units > 0, "zero redemption");
        _burn(msg.sender, units);
        emit Redeemed(msg.sender, units);
    }

    function _update(address from, address to, uint256 units) internal override {
        require(!paused, "paused");
        require(from == address(0) || eligible[from], "sender restricted");
        require(to == address(0) || eligible[to], "recipient restricted");
        if (msg.sender != from && from != address(0))
            require(eligible[msg.sender], "operator restricted");
        super._update(from, to, units);
    }
}
