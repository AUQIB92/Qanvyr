// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import "./AssetUnits.sol";

/// Deploys a new AssetUnits instance. No arbitrary external calls or key recovery override.
contract ControlledIssuer {
    enum Action { Eligibility, Issue, Resume, ReplaceOfficer }
    struct Request {
        Action action;
        address target;
        uint256 value;
        address maker;
        uint64 expires;
        uint64 epoch;
    }
    AssetUnits public immutable token;
    address[3] public officers;
    uint64 public epoch;
    uint256 public nextId;
    mapping(uint256 => Request) public requests;

    event Proposed(uint256 indexed id, address indexed maker, Action action, address target,
                   uint256 value, uint64 expires, uint64 epoch);
    event Executed(uint256 indexed id, address indexed approver);
    event Cancelled(uint256 indexed id, address indexed officer);
    event EmergencyPause(address indexed officer, uint64 epoch);
    event OfficerChanged(uint256 indexed slot, address indexed previous, address indexed replacement);

    modifier officer() {
        require(isOfficer(msg.sender), "officer required");
        _;
    }

    constructor(address[3] memory initial, string memory name, string memory symbol,
                bytes32 documentHash, uint256 cap) {
        for(uint256 i; i<3; ++i) {
            require(uint160(initial[i])>65535 && !isOfficer(initial[i]), "officer");
            officers[i]=initial[i];
        }
        token=new AssetUnits(name,symbol,documentHash,cap);
        token.setPaused(true);
    }

    function isOfficer(address who) public view returns(bool) {
        return who==officers[0] || who==officers[1] || who==officers[2];
    }

    function propose(Action action,address target,uint256 value,uint64 expires)
        external officer returns(uint256 id) {
        require(expires>block.timestamp && expires<=block.timestamp+1 days, "expiry");
        if(action==Action.Resume) {
            require(target==address(0) && value==0 && token.paused(), "resume");
        } else {
            require(uint160(target)>65535 && target!=address(this) && target!=address(token),"target");
            if(action==Action.Eligibility) require(value<=1,"eligibility");
            if(action==Action.Issue) require(value>0 && token.eligible(target) && !token.paused(),"issue");
            if(action==Action.ReplaceOfficer) require(value<3 && !isOfficer(target),"replacement");
        }
        id=++nextId;
        requests[id]=Request(action,target,value,msg.sender,expires,epoch);
        emit Proposed(id,msg.sender,action,target,value,expires,epoch);
    }

    function approve(uint256 id,bytes32 expected) external officer {
        Request memory r=requests[id];
        require(r.maker!=address(0) && r.maker!=msg.sender,"second officer required");
        require(r.epoch==epoch && block.timestamp<r.expires,"stale");
        require(expected==keccak256(abi.encode(block.chainid,address(this),id,r)),"request mismatch");
        delete requests[id];
        if(r.action==Action.Eligibility) {
            token.setEligible(r.target,r.value==1);
            // Changing eligibility invalidates outstanding issuance and resume requests.
            ++epoch;
        } else if(r.action==Action.Issue) {
            token.issue(r.target,r.value);
        } else if(r.action==Action.Resume) {
            require(token.paused(),"already active");
            token.setPaused(false);
            ++epoch;
        } else {
            emit OfficerChanged(r.value,officers[r.value],r.target);
            officers[r.value]=r.target;
            ++epoch;
        }
        emit Executed(id,msg.sender);
    }

    function cancel(uint256 id) external officer {
        require(requests[id].maker!=address(0),"unknown");
        delete requests[id];
        emit Cancelled(id,msg.sender);
    }

    function pause() external officer {
        require(!token.paused(),"already paused");
        token.setPaused(true);
        emit EmergencyPause(msg.sender,++epoch);
    }
}
