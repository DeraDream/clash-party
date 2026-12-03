import { Button, Card, CardBody, CardFooter } from '@heroui/react'
import { IoShieldCheckmarkOutline } from 'react-icons/io5'
import { useLocation } from 'react-router-dom'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useAppConfig } from '@renderer/hooks/use-app-config'
import React from 'react'
import { useTranslation } from 'react-i18next'
import SiderItem from './sider-item'

const Po0Card: React.FC<{ iconOnly?: boolean; expanded?: boolean }> = ({ iconOnly, expanded }) => {
  const { t } = useTranslation()
  const { appConfig } = useAppConfig()
  const { po0CardStatus = 'col-span-1' } = appConfig || {}
  const match = useLocation().pathname === '/po0'
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: 'po0'
  })
  const title = t('po0.title')
  if (iconOnly)
    return (
      <SiderItem
        className={po0CardStatus}
        title={title}
        route="/po0"
        icon={<IoShieldCheckmarkOutline className="text-[20px]" />}
        expanded={expanded}
      />
    )
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{
        transform: CSS.Transform.toString(
          transform ? { ...transform, scaleX: 1, scaleY: 1 } : null
        ),
        transition
      }}
      className={po0CardStatus}
    >
      <Card
        fullWidth
        className={`${match ? 'bg-primary' : 'hover:bg-primary/30'} ${appConfig?.disableAnimations ? '' : 'motion-reduce:transition-transform-background'} ${isDragging ? 'scale-[0.95]' : ''}`}
      >
        <CardBody className="pb-1 pt-0 px-0">
          <Button isIconOnly className="bg-transparent pointer-events-none" variant="flat">
            <IoShieldCheckmarkOutline
              className={`${match ? 'text-primary-foreground' : 'text-foreground'} text-[24px]`}
            />
          </Button>
        </CardBody>
        <CardFooter className="pt-1">
          <h3
            className={`text-md font-bold truncate ${match ? 'text-primary-foreground' : 'text-foreground'}`}
          >
            {title}
          </h3>
        </CardFooter>
      </Card>
    </div>
  )
}

export default Po0Card
