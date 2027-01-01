// SPDX-License-Identifier: Apache-2.0
// Hardhat artifact adapter. No changes to the user's network configuration or HRE.
import * as ethers from 'ethers';
import {Wallet} from './ethers.js';

export function hardhatEthers(hre,...signers){
  if(!hre?.artifacts?.readArtifact||!signers.length||!signers.every(s=>s instanceof Wallet&&s.provider))
    throw Error('Pass the Hardhat runtime and connected PQ wallets');
  const provider=signers[0].provider;
  if(!signers.every(s=>s.provider===provider))throw Error('Expected one shared provider');
  const getSigners=async()=>signers.slice();
  const getContractAt=async(name,address,runner=signers[0])=>{
    const abi=typeof name==='string'?(await hre.artifacts.readArtifact(name)).abi:name;
    return new ethers.Contract(address,abi,runner);
  };
  const getContractFactory=async(name,runner=signers[0])=>{
    const {abi,bytecode}=await hre.artifacts.readArtifact(name);
    if(!ethers.isHexString(bytecode,true)||bytecode==='0x')
      throw Error('A deployable artifact with linked creation bytecode is required');
    return new ethers.ContractFactory(abi,bytecode,runner);
  };
  const deployContract=async(name,args=[],runner=signers[0])=>
    (await getContractFactory(name,runner)).deploy(...args);
  return { ...ethers,Wallet,provider,getSigners,getContractAt,getContractFactory,deployContract };
}
