"""Deployable observation-only actor. Uses PyTorch and no referee or training module."""
import torch
from torch import nn
from torch.nn import functional as F
from typing import NamedTuple

class Observation(NamedTuple):
    board: torch.Tensor
    meta: torch.Tensor
    actions: torch.Tensor
    domain: torch.Tensor

# Graph block and encoder inherited from the project's original net.py.
class Block(nn.Module):
    def __init__(self,d,global_attn):
        super().__init__()
        self.node=nn.LayerNorm(d)
        self.mix=nn.Linear(4*d,d)
        self.ff=nn.Sequential(nn.LayerNorm(d),nn.Linear(d,d*3),nn.GELU(),nn.Linear(d*3,d))
        self.global_attn=global_attn
        if global_attn:
            self.pre=nn.LayerNorm(d)
            self.qkv=nn.Linear(d,d*3)
            self.out=nn.Linear(d,d)
    def forward(self,x,adj):
        z=self.node(x)
        n=(adj@z).chunk(3,dim=1)
        x=x+self.mix(torch.cat((z,*n),dim=2))
        if self.global_attn:
            b,n,d=x.shape
            q,k,v=self.qkv(self.pre(x)).reshape(b,n,3,4,d//4).permute(2,0,3,1,4).unbind(0)
            y=F.scaled_dot_product_attention(q,k,v)
            x=x+self.out(y.transpose(1,2).reshape(b,n,d))
        return x+self.ff(x)

class Actor(nn.Module):
    def __init__(self):
        super().__init__()
        d=192
        self.register_buffer('adj',torch.zeros(387,129))
        self.register_buffer('geo',torch.zeros(129,10))
        self.register_buffer('scales',torch.tensor([400,70]+[1,25,1]*4).float())
        self.register_buffer('bit',torch.tensor([1<<i for i in range(12)]))
        self.owner=nn.Embedding(5,12)
        self.rank=nn.Embedding(13,24)
        self.loss=nn.Embedding(13,8)
        self.origin=nn.Embedding(130,12)
        self.square=nn.Embedding(129,24)
        self.project=nn.Linear(110,d)
        self.overview=nn.Linear(14,d)
        self.blocks=nn.ModuleList([Block(d,i%2==1)for i in range(6)])
        self.norm=nn.LayerNorm(d)
        self.belief=nn.Sequential(nn.Linear(d,96),nn.GELU(),nn.Linear(96,12))
        self.value=nn.Sequential(nn.Linear(2*d,56),nn.GELU(),nn.Linear(56,3))
        self.length=nn.Embedding(73,16)
        self.policy=nn.Sequential(nn.Linear(3*d+16,320),nn.GELU(),nn.Linear(320,128),nn.GELU(),nn.Linear(128,1))
        self.feedback=nn.Linear(12,d,bias=False)
        self.fuse=Block(d,True)
        for m in [self.fuse.mix,self.fuse.out,self.fuse.ff[-1]]:
            nn.init.zeros_(m.weight)
            nn.init.zeros_(m.bias)
        assert sum(p.numel()for p in self.parameters())==3492588

    def inherit(self,state):
        own=self.state_dict()
        base={k:v for k,v in state.items() if k in own and not k.startswith(('fuse.','feedback.'))}
        missing,extra=self.load_state_dict(base,strict=False)
        assert not extra and all(k.startswith(('fuse.','feedback.'))for k in missing)
        assert sum(p.numel()for k,p in self.named_parameters()if k in base)==2971308
        return self

    def forward(self,obs):
        if type(obs) is not Observation:raise TypeError('expected seat observation')
        x,meta,pairs,domain=obs
        x=x.long();b=len(x)
        owner,rank,lo,hi,moved,wins,lost,idle,origin,depart,arrival,revealed,reach=x.unbind(2)
        # Even malformed rank columns cannot expose a non-public piece.
        rank=rank.masked_fill((owner!=1)&~((rank==10)&(revealed==1)),0)
        cand=((lo+256*hi).unsqueeze(-1).bitwise_and(self.bit)>0).float()
        cont=torch.stack((moved,wins/5,idle/16,depart/12,arrival/12,revealed,reach/30,(owner==0).float()),2)
        z=torch.cat((self.owner(owner),self.rank(rank),self.loss(lost),self.origin(origin),
                     self.square.weight.expand(b,-1,-1),cand,self.geo.expand(b,-1,-1),cont),2)
        z=self.project(z)+self.overview(meta.float()/self.scales).unsqueeze(1)
        for block in self.blocks:z=block(z,self.adj)
        legal=(domain.long().unsqueeze(-1)&self.bit)>0
        log_id=self.belief(self.norm(z)).float().masked_fill(~legal,-1e6)
        posterior=log_id.softmax(-1)*legal
        # Scores start at the inherited trunk. Only the new block sees the injected posterior.
        u=z+self.feedback(posterior)
        z=self.norm(z+(self.fuse(u,self.adj)-u))
        ctx=z.mean(1)
        value=self.value(torch.cat((ctx,z.amax(1)),1)).float()
        src,dst,length=pairs.long().unbind(2)
        batch=torch.arange(b,device=x.device)[:,None]
        feats=torch.cat((z[batch,src],z[batch,dst],ctx[:,None].expand(-1,pairs.size(1),-1),self.length(length)),2)
        logits=self.policy(feats).squeeze(-1).float().masked_fill(length==0,-1e6)
        return logits,value,log_id
